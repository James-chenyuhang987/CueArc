"""Immutable installer inputs. Update sizes and SHA-256 together when changing revisions."""

REVISION = "19671f406d603126926c1b7e2adc169acbcade22"
SOURCE = ("https://codeload.github.com/ACE-Music/ACE-Step-1.5/zip/dce621408bee8c31b4fcf4811682eb9359e1bc94",
          9124267, "f968799d3b74032fa24b1e86cb4adfda45071daf4745d2ecd6ba24d8f0f23bc0")
UV = {
    "mac": ("https://files.pythonhosted.org/packages/4b/40/b08c15b1f886c90739241f121b0d9f786ffecc2a682b1e75f29cfb377a7e/uv-0.12.18-py3-none-macosx_11_0_arm64.whl",
        17080512, "9aa0ef69c7cb2aff485a0e9ce46feeb7b6dbeef3d796ffd04b944cf355ba8334"),
    "windows": ("https://files.pythonhosted.org/packages/86/b3/5f33b9bad8cb875ed547ef8aa403d423a2610f23f619f687308761dd02e1/uv-0.12.18-py3-none-win_amd64.whl",
        17986064, "0a3c4e415515bd4c24c7516523d9042a2957ce716423e193f8b2be9fb8773340"),
    "linux": ("https://files.pythonhosted.org/packages/67/67/def11543e7bd3b4219ca29afd66f3accab641324bd2e426cb788083c56c5/uv-0.12.18-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
        20450568, "fbe0489871e74ebfb70379a32526c62b9fb615acf13576b9f19bc09a142f62b0"),
}
WEIGHTS = {
    "Qwen3-Embedding-0.6B/added_tokens.json": (707, "c0284b582e14987fbd3d5a2cb2bd139084371ed9acbae488829a1c900833c680"),
    "Qwen3-Embedding-0.6B/chat_template.jinja": (4116, "87a2728cb8dc9fe424d624542f6060ec05a1d285ebbec578bb078900e33396b5"),
    "Qwen3-Embedding-0.6B/config.json": (1359, "bb23c1607cfe059a58d8f0196cf1cebb52082b1056b8e358a579da80a5759420"),
    "Qwen3-Embedding-0.6B/merges.txt": (1671853, "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"),
    "Qwen3-Embedding-0.6B/model.safetensors": (1191586416, "0437e45c94563b09e13cb7a64478fc406947a93cb34a7e05870fc8dcd48e23fd"),
    "Qwen3-Embedding-0.6B/special_tokens_map.json": (613, "76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd"),
    "Qwen3-Embedding-0.6B/tokenizer.json": (11423705, "def76fb086971c7867b829c23a26261e38d9d74e02139253b38aeb9df8b4b50a"),
    "Qwen3-Embedding-0.6B/tokenizer_config.json": (5404, "443bfa629eb16387a12edbf92a76f6a6f10b2af3b53d87ba1550adfcf45f7fa0"),
    "Qwen3-Embedding-0.6B/vocab.json": (2776833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
    "acestep-5Hz-lm-1.7B/added_tokens.json": (2217787, "db08b66a515fb5d6acca0b3492d25bb44e0deda6241fc1113ac0679d40558c48"),
    "acestep-5Hz-lm-1.7B/chat_template.jinja": (4168, "a55ee1b1660128b7098723e0abcd92caa0788061051c62d51cbe87d9cf1974d8"),
    "acestep-5Hz-lm-1.7B/config.json": (1385, "73515ca4bfd86a5b56f28bf680311d1911e159c85d7f7ceb2188e310007c9010"),
    "acestep-5Hz-lm-1.7B/merges.txt": (1671853, "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"),
    "acestep-5Hz-lm-1.7B/model.safetensors": (3708521528, "f161689da73e5ecefa28ff780d51c2d92a00f056d021d7933c779ed5c6cd7db8"),
    "acestep-5Hz-lm-1.7B/special_tokens_map.json": (1824199, "76e233bfc357b0b03d7b6e6ba8e799244f358552575a7cdadb78d3d19106b298"),
    "acestep-5Hz-lm-1.7B/tokenizer.json": (24321939, "35af56c3f5cb3ea2cc578aa28a8937770981d504f183ac5c8c38baf4bbd4af4d"),
    "acestep-5Hz-lm-1.7B/tokenizer_config.json": (14072925, "6cd70cdd89425971794f5235562edcc608b0629a6c4686ae51a8b8c8b8ba5e95"),
    "acestep-5Hz-lm-1.7B/vocab.json": (2776833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
    "acestep-v15-turbo/config.json": (1968, "74745ff704ea49164c3d2d1c99fc0670f3fc635a869f0aec2d1311e6a52d400a"),
    "acestep-v15-turbo/model.safetensors": (4787825604, "3f6e0797fad420a39bd33979eb6e840e30989e34a3794e843d23b60ec6e422d7"),
    "acestep-v15-turbo/silence_latent.pt": (3841215, "a778e9dd942f5e8b2c09c55370782d318834432b03dabbcdf70e6ed49ad6358b"),
    "config.json": (1968, "74745ff704ea49164c3d2d1c99fc0670f3fc635a869f0aec2d1311e6a52d400a"),
    "vae/config.json": (425, "14e019904df567f26df750317a70e2bd08f9f8f3c40ff4a24c97d1cd3f20ccd2"),
    "vae/diffusion_pytorch_model.safetensors": (337431388, "da17edb604c40deaf09e9b24974e590d1ca83a374070e5d0884cfa4bed9a99b0"),
}

LM4_REVISION = "0a3ec94b557aea7d508da38b31cfe7341f6ff737"
LM4_WEIGHTS = {
    "added_tokens.json": (2217787, "db08b66a515fb5d6acca0b3492d25bb44e0deda6241fc1113ac0679d40558c48"),
    "chat_template.jinja": (4168, "a55ee1b1660128b7098723e0abcd92caa0788061051c62d51cbe87d9cf1974d8"),
    "config.json": (1562, "211bb68b2d641360526e4654b524e508f4046c1292016c08555bb877bd686d1b"),
    "merges.txt": (1671853, "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"),
    "model-00001-of-00002.safetensors": (4999914896, "ada9d0d4ff48f112de3f7b82cd4e7d57b4245932657e8b8edc9a5ded6a23b77f"),
    "model-00002-of-00002.safetensors": (3379239240, "6302100c3577e2f1dbf32573e9b5e6e6b1bea7af101b433c2d3d6280faa8ab68"),
    "model.safetensors.index.json": (32818, "8a9ec992fbae144ba9b40521f8763a3419546bd7a8864d80b0c3f1e1e3678fcf"),
    "special_tokens_map.json": (1824199, "76e233bfc357b0b03d7b6e6ba8e799244f358552575a7cdadb78d3d19106b298"),
    "tokenizer.json": (24321939, "35af56c3f5cb3ea2cc578aa28a8937770981d504f183ac5c8c38baf4bbd4af4d"),
    "tokenizer_config.json": (14072925, "6cd70cdd89425971794f5235562edcc608b0629a6c4686ae51a8b8c8b8ba5e95"),
    "vocab.json": (2776833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
}
