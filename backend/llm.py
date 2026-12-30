"""语言模型接入。订阅使用本机官方客户端，API 密钥使用已允许的服务地址。

使用 httpx 调用兼容接口。TrueMaaS 使用 Responses API，其余服务使用 Chat Completions。

安全要点（都不是可选项）：
  - key 只存后端。这个项目有 cloudflared 隧道会把服务暴露到公网，前端代码和
    localStorage 对拿到链接的人都是可读的，存前端等于直接泄露。
  - 配置文件权限 0600，且必须在 .gitignore 里。
  - 任何接口都不回显明文 key，只回 has_key 与掩码。
  - base_url 做**严格主机匹配**，不是子串包含。NextChat 2026-06 的漏洞就是转发时
    对目标 host 用子串匹配，攻击者伪造 URL 就能把后端保存的 key 转发到自己服务器。
  - 语言模型接口仅由本机管理服务提供。
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import tempfile
import time
from collections import deque
from contextlib import nullcontext
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import httpx

try:
    from . import subscriptions
    from .config import LLM_CONFIG_PATH
except ImportError:
    import subscriptions
    from config import LLM_CONFIG_PATH

logger = logging.getLogger(__name__)

TRUEMAAS_HOST = "truemaas.com"
TRUEMAAS_RESPONSES_URL = f"https://{TRUEMAAS_HOST}/v1/responses"
# 12,000 token 的分谱即使逐字发送 SSE，通常也远小于此值。
MAX_RESPONSES_BYTES = 8 * 1024 * 1024

# ---- base_url 主机白名单 ----
# 精确主机名匹配（大小写不敏感），不做任何子串/前缀判断。
ALLOWED_HOSTS = {
    TRUEMAAS_HOST,
    "api.openai.com",
    "api.deepseek.com",
    "open.bigmodel.cn",
    "api.moonshot.cn",
    "api.moonshot.ai",
    "openrouter.ai",
    "dashscope.aliyuncs.com",
    "api.siliconflow.cn",
    "generativelanguage.googleapis.com",
    "api.anthropic.com",
}
# 本机模型（Ollama / LM Studio / vLLM）
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0"}

REQUEST_TIMEOUT = 90.0
PROBE_TIMEOUT = 20.0
SUBSCRIPTION_PROBE_TIMEOUT = 60.0
# 测试结果只保留在本次运行中，配置文件变更后即失效。
_last_probe: tuple[str, dict] | None = None
MAX_JSON_RETRIES = 2

# ---- 限流 ----
RATE_PER_MINUTE = 10
RATE_PER_DAY = 200
_calls: deque[float] = deque()


class LLMError(RuntimeError):
    """对外可见的错误。消息里绝不能带 key。"""


# ---------------- 配置读写 ----------------

def _default_config() -> dict:
    return {
        "provider": "api",
        "subscription_models": {p: "" for p in subscriptions.CLIENTS},
        "base_url": "",
        "model": "",
        "api_key": "",
        "extra_allowed_hosts": [],
    }


def load_config() -> dict:
    p = Path(LLM_CONFIG_PATH)
    if not p.exists():
        return _default_config()
    try:
        cfg = json.loads(p.read_text(encoding="utf-8"))
    except Exception as e:
        logger.warning("LLM 配置读取失败（%s），按未配置处理", type(e).__name__)
        return _default_config()
    merged = _default_config()
    if not isinstance(cfg, dict):
        return merged
    # 缺省值兼容旧版。遇到未知接入方式时停用，不能自动改用存量密钥。
    provider = cfg.get("provider", "api")
    merged["provider"] = provider if provider in ("api", *subscriptions.CLIENTS) else "builtin"
    models = cfg.get("subscription_models")
    if isinstance(models, dict):
        for name in subscriptions.CLIENTS:
            if isinstance(models.get(name), str):
                merged["subscription_models"][name] = models[name]
    for name in ("base_url", "model", "api_key"):
        if isinstance(cfg.get(name), str):
            merged[name] = cfg[name]
    hosts = cfg.get("extra_allowed_hosts")
    if isinstance(hosts, list):
        merged["extra_allowed_hosts"] = [h.strip().lower() for h in hosts if isinstance(h, str) and h.strip()]
    return merged


def save_config(**fields) -> dict:
    """只有同一协议、主机和端口可以沿用密钥。显式传入 None 可清除密钥。"""
    cfg = load_config()
    provider = fields.get("provider", "api")
    if provider not in ("api", "builtin", *subscriptions.CLIENTS):
        raise LLMError("不支持的模型接入方式。")
    cfg["provider"] = provider
    if provider in subscriptions.CLIENTS:
        model = fields.get("subscription_model", "").strip()
        subscriptions.validate_model(provider, model)
        cfg["subscription_models"][provider] = model
    if provider != "api":
        # 订阅与内置问答只切换接入方式，不改动原 API 配置。
        fields = {}
    old_origin = _service_origin(cfg["base_url"])
    for k in ("base_url", "model"):
        if fields.get(k) is not None:
            cfg[k] = str(fields[k]).strip()
    if provider == "api" and (old_origin is None or old_origin != _service_origin(cfg["base_url"])):
        cfg["api_key"] = ""
    if "api_key" in fields:
        v = fields["api_key"]
        if v is None:
            cfg["api_key"] = ""
        elif str(v).strip():
            cfg["api_key"] = str(v).strip()
    if fields.get("extra_allowed_hosts") is not None:
        cfg["extra_allowed_hosts"] = [str(h).strip().lower() for h in fields["extra_allowed_hosts"]]

    p = Path(LLM_CONFIG_PATH)
    p.parent.mkdir(parents=True, exist_ok=True)
    # 同目录下创建仅当前用户可读写的临时文件，写完再替换，避免中途失败损坏旧配置。
    temp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=p.parent, delete=False)
    try:
        with temp:
            json.dump(cfg, temp, ensure_ascii=False, indent=2)
        os.replace(temp.name, p)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    return cfg


def _mask(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 8:
        return "*" * len(key)
    return f"{key[:4]}{'*' * 6}{key[-4:]}"


def config_revision() -> str:
    # save_config 每次原子替换文件。版本号不包含密钥或密钥的摘要。
    try:
        info = Path(LLM_CONFIG_PATH).stat()
        return f"{info.st_ino}-{info.st_mtime_ns}"
    except OSError:
        return "missing"


def public_status() -> dict:
    """给「设置」页看的状态。**绝不包含明文 key。**"""
    cfg = load_config()
    host_ok, host_reason = (True, "") if not cfg["base_url"] else _check_host(cfg["base_url"])
    provider = cfg["provider"]
    ready = provider == "api" and bool(cfg["api_key"] and cfg["base_url"] and cfg["model"] and host_ok)
    if provider in subscriptions.CLIENTS:
        ready = subscriptions.available(provider)
    revision = config_revision()
    return {
        "provider": provider,
        "subscription_models": cfg["subscription_models"],
        "revision": revision,
        "last_test": _last_probe[1] if _last_probe and _last_probe[0] == revision else None,
        "has_key": bool(cfg["api_key"]),
        "key_masked": _mask(cfg["api_key"]),
        "base_url": cfg["base_url"],
        "model": cfg["model"],
        "host_allowed": host_ok,
        "host_reason": host_reason,
        "ready": ready,
        "allowed_hosts": sorted(ALLOWED_HOSTS | set(cfg.get("extra_allowed_hosts") or [])),
    }


# ---------------- 安全校验 ----------------

def _service_origin(url: str) -> tuple[str, str, int] | None:
    try:
        parsed = urlparse(url)
        host = parsed.hostname
        port = parsed.port
    except ValueError:
        return None
    if (parsed.scheme not in ("http", "https") or not host or parsed.username is not None
            or port == 0 or parsed.netloc.endswith(":") or any(ch.isspace() for ch in url)):
        return None
    return parsed.scheme, host, port or (443 if parsed.scheme == "https" else 80)


def _check_host(base_url: str) -> tuple[bool, str]:
    """严格主机名匹配。绝不用 `in` / startswith 之类的子串判断。"""
    origin = _service_origin(base_url)
    if origin is None:
        return False, "请填写完整的 http:// 或 https:// 服务地址，检查主机名和端口，并移除登录信息。"
    _, host, _ = origin
    if host == TRUEMAAS_HOST:
        parsed = urlparse(base_url)
        if (base_url.lower().startswith("https://")
                and parsed.netloc.lower() in (TRUEMAAS_HOST, f"{TRUEMAAS_HOST}:443")
                and parsed.path.rstrip("/") in ("/v1", "/v1/responses")
                and not (parsed.params or parsed.query or parsed.fragment)):
            return True, ""
        return False, "TrueMaaS 的服务地址应为 https://truemaas.com/v1。"
    if host in LOCAL_HOSTS:
        return True, ""
    extra = {h.lower() for h in (load_config().get("extra_allowed_hosts") or [])}
    if host in ALLOWED_HOSTS or host in extra:
        return True, ""
    return False, (
        f"尚未允许连接 {host}。请检查服务地址。如需使用此服务，请在本机语言模型配置文件的 "
        "extra_allowed_hosts 中添加该主机。"
    )


def _check_rate_limit() -> None:
    now = time.time()
    while _calls and now - _calls[0] > 86400:
        _calls.popleft()
    if sum(1 for t in _calls if now - t < 60) >= RATE_PER_MINUTE:
        raise LLMError(f"调用过于频繁（每分钟上限 {RATE_PER_MINUTE} 次），请稍后再试。")
    if len(_calls) >= RATE_PER_DAY:
        raise LLMError(f"今日调用已达上限（{RATE_PER_DAY} 次）。")
    _calls.append(now)


def _scrub(text: str, key: str) -> str:
    """兜底：万一 provider 把 key 回显在错误消息里，不要让它进日志或响应。"""
    if key and key in text:
        text = text.replace(key, "***")
    return text


# ---------------- 调用 ----------------

def _extract_json(text: str) -> dict:
    """从模型输出里抠出 JSON。兼容 ```json 围栏和前后多余的说明文字。"""
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(.+?)```", text, re.S)
    if fence:
        text = fence.group(1).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        return json.loads(text[start:end + 1])
    raise ValueError("模型输出里找不到 JSON")


def _prepare_call(candidate: dict | None = None) -> tuple[dict, str]:
    """订阅只传接入方式和模型名。HTTP 请求必须验证主机。两条通路共用限流。"""
    cfg = candidate or load_config()
    provider = cfg["provider"]
    if provider in subscriptions.CLIENTS:
        _check_rate_limit()
        return {"provider": provider, "model": cfg["subscription_models"][provider]}, ""
    if provider != "api":
        raise LLMError("当前使用内置问答，请先连接语言模型。")
    if not cfg["api_key"]:
        raise LLMError("还没有配置语言模型的 API key。")
    if not cfg["base_url"] or not cfg["model"]:
        raise LLMError("还没有配置 base_url 或模型名。")
    ok, reason = _check_host(cfg["base_url"])
    if not ok:
        raise LLMError(reason)
    _check_rate_limit()

    if urlparse(cfg["base_url"]).hostname == TRUEMAAS_HOST:
        return cfg, TRUEMAAS_RESPONSES_URL
    url = cfg["base_url"].rstrip("/")
    if not url.endswith("/chat/completions"):
        url = f"{url}/chat/completions"
    return cfg, url


def _responses_text(result: dict, deltas: list[str]) -> str:
    if not isinstance(result, dict):
        raise ValueError("Responses 响应格式不正确")
    if result.get("status") not in (None, "completed") or result.get("error"):
        raise LLMError("TrueMaaS 未完成此次生成。")
    parts = []
    for item in result.get("output") or []:
        if not isinstance(item, dict):
            raise ValueError("Responses 输出项格式不正确")
        if item.get("type") == "message" and item.get("role", "assistant") == "assistant":
            for part in item.get("content") or []:
                if not isinstance(part, dict):
                    raise ValueError("Responses 消息内容格式不正确")
                if part.get("type") == "refusal":
                    raise LLMError("TrueMaaS 拒绝了此次请求。")
                if part.get("type") == "output_text":
                    parts.append(part["text"])
    text = "".join(parts or deltas).strip()
    if not text:
        raise ValueError("Responses 响应没有正文")
    return text


def _responses_event(frame: bytes, deltas: list[str]) -> Optional[str]:
    data = b"\n".join(line[5:].lstrip(b" ") for line in frame.splitlines()
                      if line.startswith(b"data:"))
    if not data or data == b"[DONE]":
        return None
    event = json.loads(data)
    kind = event["type"]
    if kind == "response.output_text.delta":
        deltas.append(event["delta"])
    elif kind == "response.completed":
        return _responses_text(event["response"], deltas)
    elif kind in ("response.failed", "response.incomplete", "response.cancelled", "error"):
        raise LLMError(f"TrueMaaS 未完成此次生成（{kind}）。")
    return None


async def _responses_http_error(resp: httpx.Response, key: str) -> None:
    # 只展示 JSON error.message，忽略错误页面、原始请求及响应头。
    message = ""
    body = bytearray()
    async for chunk in resp.aiter_bytes():
        if len(body) + len(chunk) > 8192:
            break
        body.extend(chunk)
    else:
        try:
            detail = json.loads(body)["error"]["message"]
            if isinstance(detail, str):
                message = " ".join(_scrub(detail, key).split())[:240]
        except (ValueError, TypeError, KeyError):
            pass
    httpx.Response(resp.status_code, request=resp.request, text=message).raise_for_status()


async def _truemaas_response(client: httpx.AsyncClient, cfg: dict, messages: list[dict],
                             max_tokens: int, json_mode: bool) -> str:
    payload = {
        "model": cfg["model"],
        "instructions": "\n\n".join(m["content"] for m in messages if m["role"] == "system"),
        "input": [m for m in messages if m["role"] != "system"],
        "max_output_tokens": max_tokens,
        "stream": True,
        "store": False,
    }
    if json_mode:
        payload["text"] = {"format": {"type": "json_object"}}
    headers = {"Authorization": f"Bearer {cfg['api_key']}", "User-Agent": "CueArc",
               "Accept": "text/event-stream, application/json"}
    async with client.stream("POST", TRUEMAAS_RESPONSES_URL, json=payload, headers=headers,
                             follow_redirects=False) as resp:
        if not resp.is_success:
            await _responses_http_error(resp, cfg["api_key"])
        sse = resp.headers.get("Content-Type", "").split(";")[0].strip().lower() == "text/event-stream"
        buffer = bytearray()
        received = 0
        deltas: list[str] = []
        async for chunk in resp.aiter_bytes():
            received += len(chunk)
            if received > MAX_RESPONSES_BYTES:
                raise LLMError("TrueMaaS 响应超出大小限制。")
            buffer.extend(chunk)
            if sse:
                # SSE 事件可以跨网络块；每个事件以空行分隔，兼容 LF 和 CRLF。
                while (end := re.search(rb"\r?\n\r?\n", buffer)) is not None:
                    text = _responses_event(bytes(buffer[:end.start()]), deltas)
                    del buffer[:end.end()]
                    if text is not None:
                        return text
        if sse:
            text = _responses_event(bytes(buffer), deltas)
            if text is not None:
                return text
            raise LLMError("TrueMaaS 响应流在完成前中断。")
        return _responses_text(json.loads(buffer), [])


def _client(url: str, timeout: float):
    return httpx.AsyncClient(timeout=timeout, follow_redirects=False) if url else nullcontext()


async def _request_text(client: httpx.AsyncClient | None, cfg: dict, url: str, messages: list[dict],
                        temperature: float, max_tokens: int, *, json_mode: bool = False) -> str:
    if cfg["provider"] in subscriptions.CLIENTS:
        try:
            return await subscriptions.complete(cfg["provider"], cfg["model"], messages,
                                                json_mode=json_mode, max_tokens=max_tokens,
                                                timeout=REQUEST_TIMEOUT)
        except subscriptions.SubscriptionError as exc:
            raise LLMError(str(exc)) from None
    assert client is not None
    if url == TRUEMAAS_RESPONSES_URL:
        return await _truemaas_response(client, cfg, messages, max_tokens, json_mode)

    headers = {"Authorization": f"Bearer {cfg['api_key']}", "Content-Type": "application/json"}
    payload = {"model": cfg["model"], "messages": messages, "temperature": temperature,
               "max_tokens": max_tokens}
    if json_mode:
        payload["response_format"] = {"type": "json_object"}
    resp = await client.post(url, json=payload, headers=headers)
    if json_mode and resp.status_code == 400 and "response_format" in resp.text:
        payload.pop("response_format")
        resp = await client.post(url, json=payload, headers=headers)
    resp.raise_for_status()
    return (resp.json()["choices"][0]["message"]["content"] or "").strip()


def _probe_http_message(code: int) -> str:
    # 不向浏览器转发服务商响应，部分服务会在错误内容中回显认证信息。
    hint = {
        400: "请检查模型名称和接口是否兼容。",
        401: "密钥验证失败，请检查 API 密钥。",
        402: "请检查账户余额和可用额度。",
        403: "没有访问权限，请检查密钥和模型授权。",
        404: "找不到接口或模型，请检查服务地址和模型名称。",
        408: "服务响应超时，请稍后重试。",
        429: "请求过于频繁或额度不足，请检查额度后重试。",
    }.get(code, "服务暂时不可用，请稍后重试。" if code >= 500 else "请检查服务地址和接口配置。")
    return f"{hint}（HTTP {code}）"


async def test_connection(candidate: dict | None = None) -> dict:
    """用已保存的配置做一次独立短对话，复用正常对话的白名单、限流和协议。"""
    global _last_probe
    revision = config_revision()
    cfg, url = _prepare_call(candidate)
    timeout = PROBE_TIMEOUT if url else SUBSCRIPTION_PROBE_TIMEOUT
    started = time.monotonic()
    error = ""
    try:
        async with _client(url, timeout) as client:
            text = await asyncio.wait_for(
                _request_text(client, cfg, url, [{"role": "user", "content": "Reply only with OK."}],
                              temperature=0.4, max_tokens=128),
                timeout=timeout,
            )
            if not url and text.strip().rstrip(".。").upper() != "OK":
                error = "订阅模型未按要求回复，请检查模型名称或重试。"
            elif not text.strip():
                error = "模型返回了空回复，请检查模型名称或重试。"
    except (asyncio.TimeoutError, httpx.TimeoutException):
        error = "连接超时，请检查网络或稍后重试。"
    except httpx.HTTPStatusError as exc:
        error = _probe_http_message(exc.response.status_code)
    except (httpx.RequestError, httpx.InvalidURL):
        error = "无法连接服务，请检查网络和服务地址。"
    except LLMError as exc:
        # Responses 流解析器只抛出本地定义的提示，不包含响应正文。
        error = str(exc)
    except (ValueError, TypeError, IndexError, KeyError, AttributeError):
        error = "服务回复格式异常，请确认接口与模型兼容。"
    result = {
        "ok": not error,
        "message": error,
        "latency_ms": round((time.monotonic() - started) * 1000),
        "checked_at": int(time.time()),
    }
    if candidate is None and revision == config_revision():
        _last_probe = (revision, result)
    return result


async def connect_subscription(provider: subscriptions.Provider, model: str) -> dict:
    """先用固定短句测试候选模型，失败或其他窗口已修改时保留原配置。"""
    global _last_probe
    subscriptions.validate_model(provider, model)
    revision = config_revision()
    result = await test_connection({"provider": provider, "subscription_models": {provider: model}})
    if revision != config_revision():
        raise LLMError("配置已更改，请重新打开设置。")
    if not result["ok"]:
        raise LLMError(result["message"])
    save_config(provider=provider, subscription_model=model)
    _last_probe = (config_revision(), result)
    return public_status()


async def chat_text(messages: list[dict], *, temperature: float = 0.4,
                    max_tokens: int = 900) -> str:
    """自由对话，返回纯文本。Agent 侧栏用。

    和 `chat_json` 的区别不只是要不要 JSON：这里**不做重试**。对话失败让用户自己
    再问一次就行，而构型那边失败会导致落盘一个半残结构，才值得自动重试。
    """
    cfg, url = _prepare_call()

    async with _client(url, REQUEST_TIMEOUT) as client:
        try:
            return await _request_text(client, cfg, url, messages, temperature, max_tokens)
        except httpx.HTTPStatusError as e:
            body = _scrub(e.response.text[:300], cfg["api_key"])
            code = e.response.status_code
            if code in (401, 403):
                raise LLMError(f"鉴权失败，请检查 API key。（HTTP {code}）") from None
            if code == 404:
                raise LLMError(f"接口不存在，请检查 base_url 与模型名。（HTTP {code}）") from None
            raise LLMError(f"语言模型返回 HTTP {code}：{body}") from None
        except httpx.RequestError as e:
            raise LLMError(f"连不上语言模型：{type(e).__name__}: {e}") from None
        except (ValueError, KeyError, json.JSONDecodeError) as e:
            raise LLMError(f"语言模型返回的内容无法解析：{type(e).__name__}: {e}") from None


async def chat_json(system: str, user: str, *, temperature: float = 0.35,
                    max_tokens: int = 4000) -> dict:
    """要一段 JSON 回来。失败重试至多 MAX_JSON_RETRIES 次，仍失败就明确报错。

    绝不「猜测拼接」—— 构型数据会直接决定生成什么音乐，宁可报错让用户重试，
    也不要把一个半残的结构悄悄落盘。

    `max_tokens` 必须显式发：各家兼容层的默认上限差得很远（有的只有几百），
    而 M7 的乐谱一份就是上千个数字，截断的话回来的是一段不完整的 JSON。
    Anthropic 的兼容端点更是**强制要求**这个字段。
    """
    cfg, url = _prepare_call()

    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    last_err = ""

    async with _client(url, REQUEST_TIMEOUT) as client:
        for attempt in range(MAX_JSON_RETRIES + 1):
            if attempt and not url:
                _check_rate_limit()
            try:
                content = await _request_text(client, cfg, url, messages, temperature,
                                              max_tokens, json_mode=True)
                value = _extract_json(content)
                if not isinstance(value, dict):
                    raise ValueError("模型未返回 JSON 对象")
                return value
            except httpx.HTTPStatusError as e:
                body = _scrub(e.response.text[:300], cfg["api_key"])
                last_err = f"HTTP {e.response.status_code}: {body}"
                logger.warning("LLM 调用失败（第 %d 次）：%s", attempt + 1, last_err)
                if e.response.status_code in (401, 403):
                    raise LLMError(f"鉴权失败，请检查 API key。（{last_err}）") from None
                if e.response.status_code == 404:
                    raise LLMError(f"接口不存在，请检查 base_url 与模型名。（{last_err}）") from None
            except (ValueError, KeyError, json.JSONDecodeError) as e:
                last_err = f"{type(e).__name__}: {e}"
                logger.warning("LLM 输出解析失败（第 %d 次）：%s", attempt + 1, last_err)
                # 把错误回填进对话，让模型知道上次哪里不对
                messages.append({"role": "user", "content":
                                 f"上次的回复无法解析为 JSON（{e}）。请只输出一个 JSON 对象，"
                                 f"不要有任何解释文字或 markdown 围栏。"})
            except httpx.RequestError as e:
                last_err = f"{type(e).__name__}: {e}"
                logger.warning("LLM 网络错误（第 %d 次）：%s", attempt + 1, last_err)

    raise LLMError(f"语言模型调用失败（已重试 {MAX_JSON_RETRIES} 次）：{last_err}")
