# Third-party notices

本文件列出 npm 发布包中实际包含的第三方代码或数据。许可信息以各上游项目为准。

## jsQR — Apache-2.0

- 文件：`preview/assets/jsqr.js`
- 上游：<https://github.com/cozmo/jsQR>
- 版权：Copyright (c) Cosmo Wolfe
- 许可：Apache License 2.0（<https://www.apache.org/licenses/LICENSE-2.0>）
- 用途：仅在用户从图片识别二维码时于本机运行；不联网。

## qrcode-generator — MIT

- 文件：`preview/assets/qrcode-gen.js`
- 上游：<https://github.com/kazuhikoarase/qrcode-generator>
- 版权：Copyright (c) 2009 Kazuhiko Arase
- 许可：MIT License（<https://opensource.org/licenses/mit-license.php>）
- 用途：在本机把用户输入的内容编码为二维码位矩阵；不联网。

## Natural Earth — Public Domain

- 派生文件：`preview/assets/ueg-land.js`
- 上游：Natural Earth 110m land 数据（<https://www.naturalearthdata.com/>）
- 许可：Natural Earth 数据属于公有领域（public domain），可自由使用、修改和再分发。
- 用途：`scripts/bake-land.mjs` 将陆地网格量化烘焙为点云，用于 UEG 页面中的旋转地球。

## 未随包分发

- `src/orbit-boot.js` 与 `preview/orbit/`（含未获授权的中国载人航天相关 UI/徽标）仅保留为开发态内容，不进入默认构建、运行时设置入口或 npm 发布白名单。

## 合成配音说明

- `preview/voice/voice-{female,male,zh-female,zh-male}-{1..5}.ogg`（20 条中/英双语 Ogg/Opus 终端提示音）由维护者使用小米 MiMo TTS（`mimo-v2.5-tts`）针对本插件自撰脚本合成并经母带裁切与 Opus 编码生成，随包分发；若音频文件缺失或播放受阻，UEG 页面会自动回落至浏览器系统 TTS。
