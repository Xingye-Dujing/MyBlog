# 文献工作台（refmgr）格式规范

> 用途：让 AI 生成能被文献工作台 导入 / 互通的文件。逐行核对
> `public/zen-refmgr.js` 的导入、导出、备份与共享快照实现写出。

## 0. 入口一览

| 通道 | 入口 | 接受的文件 | 顶层硬性要求 |
|---|---|---|---|
| 题录导入 | 采集 → 文件导入 / 选择文件 | BibTeX(`.bib`)、RIS(`.ris`)、CSV(`.csv`)、TSV(`.tsv`)、CSL JSON / JSON(`.json`) | BibTeX 形如 `@type{key,...}`；RIS 用 `TY -`/`TI -` 行；CSV/TSV 首行为表头 |
| 备份恢复 | 导出 → 导入备份 | ZenBackup 清单(`.json`) | `format:"zen-backup"`、`v:1`、`products[].id="refmgr"`、`data.refs[]` 为数组 |
| 卡片包 | 采集 / 互通 | ZenCard 包(`.json`) | `format:"zen-card-pack"`、`v:1`、`cards[]`，每张卡通过 `zen-card` 校验 |
| AI 互通快照 | 互通 → 发送到 AI 工作区（本地生成，不经文件） | `omm.refmgr.snapshot` | `app:"refmgr"`、`v:1`、`refs[]` 为数组 |

## 1. AI 互通快照（`omm.refmgr.snapshot`）

由 `window.ZenRefAI.snapshot()` 生成，通过 `OMMShare.send({to:'ai', format:'omm.refmgr.snapshot', payload})` 发往 AI 工作区。AI 工作区把它写入 `omm.ai.inbox.v1` 作为下次对话上下文。页面本身不运行生成式 AI。

```json
{
  "app": "refmgr",
  "v": 1,
  "scope": "selected",
  "exportedAt": "2026-01-01T00:00:00Z",
  "style": "GB/T 7714-2025 顺序编码",
  "refs": [
    {
      "id": "ref1",
      "type": "article",
      "citekey": "zhang2025",
      "title": "文献题名",
      "authors": ["张三", "李四"],
      "year": "2025",
      "venue": "中国社会科学",
      "volume": "",
      "issue": "",
      "pages": "",
      "doi": "10.1000/xxxx",
      "lang": "zh-CN",
      "tags": ["方法"],
      "abstract": "摘要…"
    }
  ],
  "annotations": [
    { "refId": "ref1", "page": 0, "type": "highlight", "text": "划线的原文" }
  ],
  "cards": [
    { "kind": "quote", "text": "摘录", "categoryId": "论点" }
  ],
  "tasks": [
    { "title": "写文献回顾", "due": "2026-02-01", "done": false }
  ]
}
```

硬门槛：

1. `app` 必须是 `refmgr`，`v` 必须是数字 `1`。
2. `refs`、`annotations`、`cards`、`tasks` 四个数组都必须存在（可为空）。
3. `scope` 取 `selected` / `library` / `annotations` 之一。
4. 中英混排必须逐条填 `lang`：`zh-CN` 或 `en-US`，否则样式无法正确切换“等”与“et al.”。

## 2. 题录字段（refs[]）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| id | string | 是 | 全局唯一，产品内用 `ref` 前缀 |
| type | string | 否 | `article`/`book`/`incollection`/`inproceeding`/`thesis`/`patent`/`report`/`webpage`/`preprint`/`misc` |
| citekey | string | 否 | LaTeX 引用键，可自动生成并 pin |
| title | string | 是 | 空题名会被完整性检查标为异常 |
| authors | string[] | 否 | 中文姓名不缩写 |
| year | string | 否 | 出版年 |
| venue | string | 否 | 期刊名或出版社 |
| doi | string | 否 | 校验形如 `10.` 开头 |
| lang | string | 否 | 影响输出中的截断词与双语字段 |
| tags | string[] | 否 | 标签 |

## 3. 备份格式（ZenBackup 清单）

```json
{
  "format": "zen-backup",
  "v": 1,
  "createdAt": "2026-01-01T00:00:00Z",
  "name": "文献工作台备份",
  "products": [
    {
      "id": "refmgr",
      "name": "文献工作台",
      "version": "1",
      "savedAt": "2026-01-01T00:00:00Z",
      "data": {
        "version": 1,
        "refs": [],
        "anns": [],
        "kcards": [],
        "tasks": [],
        "collections": [],
        "searches": [],
        "settings": {}
      },
      "checksum": "…"
    }
  ]
}
```

恢复是 **替换** 语义：导入前必须先导出当前备份。`data.refs` 必须是数组，否则拒绝恢复。

## 4. BibTeX 导入约定

- 识别 `@type{key, field = {value}, ...}`，字段大小写不敏感。
- `author` 中的 ` and ` 拆成多位作者。
- `journal` / `publisher` 映射到 `venue`。
- `langid = {chinese}` 映射到 `lang:"zh-CN"`。
- 预印本用 `preprint` 类型，导出时才能得到正确类型码。

## 5. 给 AI 的提示词模板

> 生成一个 `omm.refmgr.snapshot` JSON：顶层 app=refmgr、v=1、scope=library，
> refs 为文献数组，每条含 id/type/title/authors/year/venue/doi/lang/tags，
> 并带上 annotations/cards/tasks 四个数组（可为空）。中文文献 lang 填 zh-CN，
> 英文填 en-US。只输出 JSON 本身。
