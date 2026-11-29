# tex2word（项目内置本地 fork）

本目录来自 `E:\tex2word\upstream\tex2word` 与 `E:\tex2word\tools\zh_docx.py`，随 OMM-ZEN 项目一起维护和打包。

- 上游项目：tex2word 1.2.0，MIT License，见 `LICENSE`。
- Python 源码：`src/tex2word/`。
- 中文 DOCX 后处理：`tools/zh_docx.py`。
- OMM-ZEN 仅通过 `server/tex2word_worker.py` 调用转换与校验入口，不依赖本机安装 tex2word。
- 更新此目录时，应同步 `E:\tex2word` fork 的补丁并运行 LaTeX DOCX 回归测试。
