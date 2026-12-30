"""通过官方本机客户端使用个人订阅。CueArc 不读取、保存或转发登录凭据。"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import re
import signal
import sys
import tempfile
from typing import Literal

Provider = Literal["chatgpt", "gemini"]
CLIENTS = {"chatgpt": "Codex CLI", "gemini": "Antigravity CLI"}
DEFAULT_MODELS = {"chatgpt": "", "gemini": "gemini-helium-high"}
MAX_OUTPUT = 8 * 1024 * 1024
_LOGIN_PENDING: set[str] = set()
_signed_out: set[str] = set()


class SubscriptionError(RuntimeError):
    """只使用本地生成的提示，客户端诊断可能含账号、授权链接或提示词。"""


def validate_model(provider: str, model: str) -> None:
    prefix = "gpt-" if provider == "chatgpt" else "gemini-"
    if model and not re.fullmatch(prefix + r"[a-z0-9][a-z0-9._-]{0,79}", model):
        raise SubscriptionError(f"请填写以 {prefix} 开头的模型标识，或留空使用默认模型。")


def executable(provider: Provider) -> str | None:
    name = {"chatgpt": "codex", "gemini": "agy"}[provider]
    if os.name == "nt":
        name += ".exe"
    # Finder 启动时 PATH 经常不包含用户安装目录。忽略相对路径和当前目录。
    folders = [Path(p) for p in os.get_exec_path() if os.path.isabs(p)]
    folders += [Path.home() / ".local/bin", Path(sys.executable).parent]
    if sys.platform == "darwin":
        folders += [Path("/opt/homebrew/bin"), Path("/usr/local/bin")]
        if provider == "chatgpt":
            folders += [Path("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"),
                        Path("/Applications/Codex.app/Contents/Resources")]
    for folder in folders:
        path = folder / name
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
    return None


def _environment() -> dict[str, str]:
    # 只继承登录、浏览器和网络所需变量，不传入任何 API 密钥、服务地址或应用配置。
    allowed = {
        "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "TMP", "TEMP",
        "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "WINDIR", "PROGRAMFILES",
        "DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS",
        "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "XDG_DATA_HOME", "CODEX_HOME",
        "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
    }
    return {k: v for k, v in os.environ.items() if k.upper() in allowed}


async def _read(stream: asyncio.StreamReader) -> bytes:
    data = bytearray()
    while chunk := await stream.read(65536):
        data.extend(chunk)
        if len(data) > MAX_OUTPUT:
            raise SubscriptionError("订阅客户端输出过长，请缩短请求。")
    return bytes(data)


async def _run(exe: str, args: list[str], *, timeout: float, data: bytes = b"") -> tuple[int, bytes, bytes]:
    # 不调用 shell，提示词只走标准输入。每次使用新的空目录，避免加载项目文件和规则。
    try:
        with tempfile.TemporaryDirectory(prefix="cuearc-model-") as cwd:
            proc = await asyncio.create_subprocess_exec(
                exe, *args, cwd=cwd, env=_environment(), start_new_session=os.name == "posix",
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )

            async def write():
                try:
                    proc.stdin.write(data)
                    await proc.stdin.drain()
                except (BrokenPipeError, ConnectionResetError):
                    pass
                finally:
                    proc.stdin.close()

            try:
                _, stdout, stderr, code = await asyncio.wait_for(asyncio.gather(
                    write(), _read(proc.stdout), _read(proc.stderr), proc.wait(),
                ), timeout)
                return code, stdout, stderr
            except BaseException:
                # 超时或取消时一并清理 CLI 的子进程。
                try:
                    if os.name == "posix":
                        os.killpg(proc.pid, signal.SIGKILL)
                    elif proc.returncode is None:
                        proc.kill()
                except ProcessLookupError:
                    pass
                await asyncio.gather(proc.stdout.read(), proc.stderr.read(), proc.wait(), return_exceptions=True)
                raise
    except asyncio.TimeoutError:
        raise SubscriptionError("等待订阅客户端超时，请检查登录状态和网络后重试。") from None
    except OSError:
        raise SubscriptionError("无法启动订阅客户端，请检查安装和执行权限。") from None


def available(provider: Provider) -> bool:
    # /api/health 频繁轮询，不在这里启动子进程。设置页和每次调用前都会重新检测。
    return provider not in _signed_out and bool(executable(provider))


async def status(provider: Provider) -> dict:
    try:
        result = await _check_status(provider)
    except SubscriptionError:
        _signed_out.add(provider)
        raise
    if result["signed_in"]:
        _signed_out.discard(provider)
    else:
        _signed_out.add(provider)
    return result


async def _check_status(provider: Provider) -> dict:
    exe = executable(provider)
    if not exe:
        return {"installed": False, "signed_in": False, "message": f"未找到 {CLIENTS[provider]}。"}
    args = ["login", "status"] if provider == "chatgpt" else ["login", "--status"]
    code, out, err = await _run(exe, args, timeout=10)
    report = (out + err).lower()
    if b"api key" in report or b"api_key" in report:
        raise SubscriptionError(f"{CLIENTS[provider]} 当前使用 API 密钥，请先在客户端切换为个人账号登录。")
    if code == 0:
        if provider == "chatgpt" and b"logged in using chatgpt" not in report:
            raise SubscriptionError("请先在 Codex CLI 中选择使用 ChatGPT 登录。")
        return {"installed": True, "signed_in": True, "message": "已登录"}
    if code != 1 or not any(msg in report for msg in (b"not signed in", b"not logged in")):
        raise SubscriptionError(f"无法检查登录状态，请更新 {CLIENTS[provider]} 后重试。")
    return {"installed": True, "signed_in": False, "message": "尚未登录"}


async def login(provider: Provider) -> dict:
    if provider in _LOGIN_PENDING:
        raise SubscriptionError("正在登录，请先在浏览器完成授权。")
    _LOGIN_PENDING.add(provider)
    try:
        current = await status(provider)
        if current["signed_in"] or not current["installed"]:
            return current
        exe = executable(provider)
        if not exe:
            raise SubscriptionError(f"未找到 {CLIENTS[provider]}。")
        # 仅由本机设置页的明确点击触发。授权回调、刷新和存储均由客户端处理。
        code, _, _ = await _run(exe, ["login"], timeout=180)
        if code:
            raise SubscriptionError("登录未完成，请重试或在终端登录后重新检测。")
        return await status(provider)
    finally:
        _LOGIN_PENDING.discard(provider)


def _failure(provider: Provider, diagnostic: bytes) -> SubscriptionError:
    info = diagnostic.lower()
    if any(k in info for k in (b"quota", b"429", b"rate limit", b"usage limit", b"resource_exhausted")):
        return SubscriptionError("订阅额度不足或请求过于频繁，请查看账号用量后重试。")
    if any(k in info for k in (b"unauthorized", b"authentication", b"401", b"not logged", b"sign in")):
        return SubscriptionError("订阅登录已失效，请重新登录。")
    if b"unknown flag" in info or b"unexpected argument" in info:
        return SubscriptionError(f"请更新 {CLIENTS[provider]} 以支持订阅接入。")
    return SubscriptionError(f"{CLIENTS[provider]} 未完成请求，请检查网络、账号权限和模型名称。")


async def complete(provider: Provider, model: str, messages: list[dict], *, json_mode: bool,
                   max_tokens: int, timeout: float) -> str:
    validate_model(provider, model)
    session = await status(provider)
    if not session["signed_in"]:
        raise SubscriptionError(f'{session["message"]}请在设置中连接 {CLIENTS[provider]}。')
    exe = executable(provider)
    if not exe:
        raise SubscriptionError(f"未找到 {CLIENTS[provider]}。")
    prompt = (
        "你是 CueArc 的纯文本模型。不要使用工具、执行命令、联网或访问文件。"
        "以下 JSON 数组按顺序给出消息，system 是应用要求，assistant 是历史回复。只回答最后的用户请求。"
        f"输出不超过 {max_tokens} tokens。"
        + ("只输出一个合法 JSON 对象，不加解释或代码围栏。" if json_mode else "")
        + "\n" + json.dumps(messages, ensure_ascii=False)
    )
    if provider == "chatgpt":
        args = ["exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config",
                "--sandbox", "read-only", "-c", 'forced_login_method="chatgpt"', "-c", 'web_search="disabled"']
        for feature in ("shell_tool", "unified_exec", "apps", "plugins", "hooks", "memories", "multi_agent"):
            args.extend(["--disable", feature])
        if model:
            args.extend(["--model", model])
        code, out, err = await _run(exe, [*args, "-"], timeout=timeout, data=prompt.encode())
        if code:
            raise _failure(provider, err)
        response = out.decode("utf-8", errors="replace")
    else:
        settings = {
            "modelProvider": "", "useG1Credits": False, "agentMode": "", "toolPermission": "strict",
            "allowNonWorkspaceAccess": False,
            "permissions": {"deny": ["read_file(*)", "write_file(*)", "command(*)",
                                     "read_url(*)", "execute_url(*)", "mcp(*)"]},
        }
        args = ["--no-server", "--settings", json.dumps(settings), "--disable-slash-commands",
                "--model", model or DEFAULT_MODELS[provider],
                "--input-format", "stream-json", "--output-format", "stream-json"]
        event = {"event": "user", "message": {"content": prompt}}
        code, out, err = await _run(exe, args, timeout=timeout,
                                    data=(json.dumps(event, ensure_ascii=False) + "\n").encode())
        try:
            final = json.loads(out.strip().splitlines()[-1])
            result = final["result"] if final["event"] == "result" else {}
            if code or result.get("status") != "SUCCESS":
                raise _failure(provider, err + str(result.get("error", "")).encode())
            response = result["response"]
        except (ValueError, KeyError, TypeError, IndexError, AttributeError):
            raise _failure(provider, err) from None
    if not isinstance(response, str) or not response.strip():
        raise SubscriptionError("订阅模型没有返回正文，请重试。")
    return response.strip()
