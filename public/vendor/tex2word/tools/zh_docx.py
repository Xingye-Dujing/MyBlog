"""tex2word 输出的中文排版后处理（面向国内论文/报告）。

处理项（可用开关关闭）：
  1. 题注/标题标签汉化：Figure/Table/Contents/References -> 图/表/目录/参考文献
  2. --caption-space：题注改成“图 1 说明”，去掉英文的冒号
  3. --strip-heading-numbers：去掉 Word 自动标题编号（LaTeX 里 secnumdepth=-1
     或标题自带“一、”时，否则会重复成“1 一、……”）
  4. --indent-chars N：正文段落首行缩进 N 字符（默认 2）
  5. --three-line：booktabs 表格 -> 三线表
  6. --page-numbers：页脚居中页码（PAGE 域）
  7. --body-size / --line-spacing：正文五号（10.5pt）、行距 1.25

用法：
    python zh_docx.py in.docx [-o out.docx] --cn
    python zh_docx.py in.docx -o out.docx --three-line --strip-heading-numbers
"""

from __future__ import annotations

import argparse
import shutil
import sys
import zipfile
from pathlib import Path

from lxml import etree

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {"w": W}

LABELS = {
    "Figure": "图",
    "Table": "表",
    "Contents": "目录",
    "References": "参考文献",
    "Bibliography": "参考文献",
    "Abstract": "摘要",
    "Appendix": "附录",
    "Algorithm": "算法",
    "Listing": "代码",
}

PARTS = ("word/document.xml", "word/header1.xml", "word/footer1.xml")

FOOTER_XML = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="{W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>
<w:r><w:fldChar w:fldCharType="begin"/></w:r>
<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
<w:r><w:fldChar w:fldCharType="separate"/></w:r>
<w:r><w:t>1</w:t></w:r>
<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>"""


def _w(tag: str) -> str:
    return f"{{{W}}}{tag}"


def _get_or_make(parent, tag: str):
    el = parent.find(_w(tag))
    if el is None:
        el = etree.SubElement(parent, _w(tag))
    return el


def _set_border(parent, tag: str, val: str, sz: int = 4) -> None:
    el = _get_or_make(parent, tag)
    el.set(_w("val"), val)
    for attr in ("sz", "space", "color"):
        el.attrib.pop(_w(attr), None)
    if val != "none":
        el.set(_w("sz"), str(sz))
        el.set(_w("space"), "0")
        el.set(_w("color"), "auto")


def three_line_tables(root) -> int:
    """把整表全框线改成三线表：顶线/底线加粗，去掉竖线与内部横线，表头下单线。"""
    count = 0
    for tbl in root.iter(_w("tbl")):
        tblPr = tbl.find(_w("tblPr"))
        if tblPr is None:
            tblPr = etree.Element(_w("tblPr"))
            tbl.insert(0, tblPr)
        borders = _get_or_make(tblPr, "tblBorders")
        _set_border(borders, "top", "single", 8)
        _set_border(borders, "bottom", "single", 8)
        for tag in ("left", "right", "insideV", "insideH"):
            _set_border(borders, tag, "none")

        rows = tbl.findall(_w("tr"))
        if len(rows) > 1:
            for tc in rows[0].findall(_w("tc")):
                tcPr = tc.find(_w("tcPr"))
                if tcPr is None:
                    tcPr = etree.Element(_w("tcPr"))
                    tc.insert(0, tcPr)
                tcb = _get_or_make(tcPr, "tcBorders")
                _set_border(tcb, "bottom", "single", 4)
        count += 1
    return count


def _style_of(p) -> str | None:
    st = p.find(f"{_w('pPr')}/{_w('pStyle')}")
    return st.get(_w("val")) if st is not None else None


def localize_labels(root) -> int:
    hits = 0
    for t in root.iter(_w("t")):
        text = t.text
        if not text:
            continue
        stripped = text.strip()
        if stripped not in LABELS:
            continue
        lead = text[: len(text) - len(text.lstrip())]
        trail = text[len(text.rstrip()) :]
        t.text = lead + LABELS[stripped] + trail
        hits += 1
    return hits


def caption_separators(root) -> int:
    """Caption 段落里的 “: ” -> 空格（对应 LaTeX labelsep=quad）。"""
    hits = 0
    for p in root.iter(_w("p")):
        if _style_of(p) != "Caption":
            continue
        for t in p.iter(_w("t")):
            if t.text in (": ", ":", ":  "):
                t.text = " "
                hits += 1
    return hits


def strip_heading_numbers(root) -> int:
    hits = 0
    for p in root.iter(_w("p")):
        style = _style_of(p) or ""
        if not style.startswith("Heading"):
            continue
        pPr = p.find(_w("pPr"))
        if pPr is None:
            continue
        numPr = pPr.find(_w("numPr"))
        if numPr is not None:
            pPr.remove(numPr)
            hits += 1
    return hits


def indent_body(root, chars: int) -> int:
    if chars <= 0:
        return 0
    hits = 0
    for p in root.iter(_w("p")):
        style = _style_of(p)
        if style not in (None, "Normal", "BodyText"):
            continue
        if not "".join(t.text or "" for t in p.iter(_w("t"))).strip():
            continue
        pPr = _get_or_make(p, "pPr")
        jc = pPr.find(_w("jc"))
        if jc is not None and jc.get(_w("val")) in ("center", "end", "right"):
            continue
        ind = _get_or_make(pPr, "ind")
        ind.set(_w("firstLineChars"), str(chars * 100))
        ind.set(_w("firstLine"), str(chars * 210))
        hits += 1
    return hits


def body_defaults(styles_root, size_pt: float | None, line: float | None) -> int:
    dd = styles_root.find(_w("docDefaults"))
    if dd is None:
        return 0
    changed = 0
    if size_pt:
        rpr = dd.find(f"{_w('rPrDefault')}/{_w('rPr')}")
        if rpr is not None:
            sz = rpr.find(_w("sz"))
            if sz is None:
                sz = etree.SubElement(rpr, _w("sz"))
            sz.set(_w("val"), str(int(round(size_pt * 2))))
            changed += 1
    if line:
        ppr = dd.find(f"{_w('pPrDefault')}/{_w('pPr')}")
        if ppr is not None:
            sp = ppr.find(_w("spacing"))
            if sp is None:
                sp = etree.SubElement(ppr, _w("spacing"))
            sp.set(_w("line"), str(int(round(line * 240))))
            sp.set(_w("lineRule"), "auto")
            sp.set(_w("after"), "0")
            changed += 1
    return changed


def add_page_numbers(root_doc, root_rels, root_ct) -> bool:
    """加页脚 PAGE 域；返回是否改动。"""
    body = root_doc.find(_w("body"))
    sect = body.find(_w("sectPr")) if body is not None else None
    if sect is None:
        return False
    if sect.find(_w("footerReference")) is not None:
        return False

    pkg_rel = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"
    existing = {r.get("Id") for r in root_rels}
    n = 1
    while f"rId{n}" in existing:
        n += 1
    rel_id = f"rId{n}"
    el = etree.SubElement(root_rels, pkg_rel)
    el.set("Id", rel_id)
    el.set("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer")
    el.set("Target", "footer1.xml")

    ref = etree.Element(_w("footerReference"))
    ref.set(_w("type"), "default")
    ref.set(f"{{{R}}}id", rel_id)
    sect.insert(0, ref)

    ct = "{http://schemas.openxmlformats.org/package/2006/content-types}"
    ov = etree.SubElement(root_ct, f"{ct}Override")
    ov.set("PartName", "/word/footer1.xml")
    ov.set("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml")
    return True


def center_title(root, size_pt: float = 16.0) -> int:
    """第一个标题之前的“全加粗”段落当作题目：居中、取消缩进、设字号。"""
    body = root.find(_w("body"))
    if body is None:
        return 0
    hits = 0
    for p in body.iter(_w("p")):
        if (_style_of(p) or "").startswith("Heading"):
            break
        runs = [r for r in p.iter(_w("r")) if (r.findtext(_w("t")) or "").strip()]
        if not runs:
            continue
        def bold(r) -> bool:
            b = r.find(f"{_w('rPr')}/{_w('b')}")
            return b is not None and b.get(_w("val"), "true") not in ("0", "false")
        if not all(bold(r) for r in runs):
            continue
        pPr = _get_or_make(p, "pPr")
        ind = pPr.find(_w("ind"))
        if ind is not None:
            pPr.remove(ind)
        jc = _get_or_make(pPr, "jc")
        jc.set(_w("val"), "center")
        for r in runs:
            rPr = _get_or_make(r, "rPr")
            sz = _get_or_make(rPr, "sz")
            sz.set(_w("val"), str(int(size_pt * 2)))
        hits += 1
    return hits


def _column_weights(tbl, ncols: int) -> list[float]:
    """按每列最长单元格文字量给出权重，用于分配 tabularx 的 X/auto 列宽度。"""
    import unicodedata

    def width_of(s: str) -> int:
        return sum(2 if unicodedata.east_asian_width(ch) in "WF" else 1 for ch in s)

    longest = [4] * ncols
    for tr in tbl.findall(_w("tr")):
        for i, tc in enumerate(tr.findall(_w("tc"))):
            if i >= ncols:
                break
            text = "".join(t.text or "" for t in tc.iter(_w("t")))
            if text.strip():
                longest[i] = max(longest[i], min(width_of(text.strip()), 40))
    return [float(v) for v in longest]


def fix_table_widths(root) -> int:
    """给没有宽度的列分配宽度，并把表格固定到版心宽度。

    tex2word 对 tabularx 的 X 列、l/c/r 列不写 gridCol 宽度，Word 会按自动布局
    把多列表格挤成一条；这里按版心宽度把剩余空间平均分给缺宽度的列。
    """
    sect = root.find(f"{_w('body')}/{_w('sectPr')}")
    twips = 8300
    if sect is not None:
        pg = sect.find(_w("pgSz"))
        mar = sect.find(_w("pgMar"))
        if pg is not None:
            total = int(pg.get(_w("w"), "11906"))
            if mar is not None:
                total -= int(mar.get(_w("left"), "1701")) + int(mar.get(_w("right"), "1701"))
            twips = total

    changed = 0
    for tbl in root.iter(_w("tbl")):
        grid = tbl.find(_w("tblGrid"))
        if grid is None:
            continue
        cols = grid.findall(_w("gridCol"))
        if not cols:
            continue
        widths = [int(c.get(_w("w"))) if c.get(_w("w")) else None for c in cols]
        weights = _column_weights(tbl, len(cols))
        wsum = sum(weights) or len(weights)
        widths = [w if w else max(int(twips * weights[i] / wsum), 1000) for i, w in enumerate(widths)]

        # 尽量不窄于 1000 twips（约 5 个半角字符）；超版心时从最宽的列里扣
        total = sum(widths)
        excess = total - twips
        if excess > 0:
            while excess > 0:
                wide = [i for i, w in enumerate(widths) if w > 1000]
                if not wide:
                    break
                room = sum(widths[i] - 1000 for i in wide)
                take = min(excess, room)
                for i in wide:
                    cut = int((widths[i] - 1000) * take / room)
                    widths[i] -= cut
                excess -= take
            total = sum(widths)
        for c, w in zip(cols, widths):
            c.set(_w("w"), str(w))

        for tr in tbl.findall(_w("tr")):
            trPr = tr.find(_w("trPr"))
            if trPr is None:
                trPr = etree.Element(_w("trPr"))
                tr.insert(0, trPr)
            if trPr.find(_w("cantSplit")) is None:
                trPr.insert(0, etree.Element(_w("cantSplit")))

        tblPr = tbl.find(_w("tblPr"))
        if tblPr is None:
            tblPr = etree.Element(_w("tblPr"))
            tbl.insert(0, tblPr)
        tblW = _get_or_make(tblPr, "tblW")
        tblW.set(_w("w"), str(total))
        tblW.set(_w("type"), "dxa")
        layout = _get_or_make(tblPr, "tblLayout")
        layout.set(_w("type"), "fixed")
        changed += 1
    return changed


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("-o", "--output")
    ap.add_argument("--cn", action="store_true", help="国内论文常用版式（= 下列各项全开）")
    ap.add_argument("--no-labels", action="store_true", help="不汉化题注标签")
    ap.add_argument("--caption-space", action="store_true", help="题注用空格代替冒号")
    ap.add_argument("--strip-heading-numbers", action="store_true", help="去掉自动标题编号")
    ap.add_argument("--indent-chars", type=int, default=0, help="正文首行缩进字符数")
    ap.add_argument("--three-line", action="store_true", help="表格改三线表")
    ap.add_argument("--fit-tables", action="store_true", help="表格按版心宽度分配列宽")
    ap.add_argument("--page-numbers", action="store_true", help="页脚加页码")
    ap.add_argument("--center-title", action="store_true", help="题目居中并放大")
    ap.add_argument("--title-size", type=float, default=16.0, help="题目字号 pt（默认三号）")
    ap.add_argument("--body-size", type=float, default=None, help="正文字号 pt")
    ap.add_argument("--line-spacing", type=float, default=None, help="行距倍数")
    args = ap.parse_args()

    if args.cn:
        args.caption_space = True
        args.strip_heading_numbers = True
        args.three_line = True
        args.fit_tables = True
        args.page_numbers = True
        args.center_title = True
        args.indent_chars = args.indent_chars or 2
        args.body_size = args.body_size or 10.5
        args.line_spacing = args.line_spacing or 1.25

    src = Path(args.input)
    dst = Path(args.output) if args.output else src.with_name(src.stem + ".zh" + src.suffix)
    if dst.resolve() == src.resolve():
        print("输出不能与输入相同", file=sys.stderr)
        return 2

    stats = {"labels": 0, "tables": 0, "heads": 0, "indent": 0, "captions": 0, "styles": 0, "titles": 0, "widths": 0}
    footer_added = False
    tmp = dst.with_suffix(dst.suffix + ".tmp")

    with zipfile.ZipFile(src) as zin:
        order = [i.filename for i in zin.infolist()]
        data = {name: zin.read(name) for name in order}

    if "word/document.xml" in data:
        root = etree.fromstring(data["word/document.xml"])
        if not args.no_labels:
            stats["labels"] = localize_labels(root)
        if args.caption_space:
            stats["captions"] = caption_separators(root)
        if args.strip_heading_numbers:
            stats["heads"] = strip_heading_numbers(root)
        if args.center_title:
            stats["titles"] = center_title(root, args.title_size)
        if args.indent_chars:
            stats["indent"] = indent_body(root, args.indent_chars)
        if args.three_line:
            stats["tables"] = three_line_tables(root)
        if args.fit_tables:
            stats["widths"] = fix_table_widths(root)
        if args.page_numbers and "word/footer1.xml" not in data:
            rels = etree.fromstring(data["word/_rels/document.xml.rels"])
            ct = etree.fromstring(data["[Content_Types].xml"])
            if add_page_numbers(root, rels, ct):
                footer_added = True
                data["word/_rels/document.xml.rels"] = etree.tostring(
                    rels, xml_declaration=True, encoding="UTF-8", standalone=True
                )
                data["[Content_Types].xml"] = etree.tostring(
                    ct, xml_declaration=True, encoding="UTF-8", standalone=True
                )
        data["word/document.xml"] = etree.tostring(
            root, xml_declaration=True, encoding="UTF-8", standalone=True
        )

    if "word/styles.xml" in data and (args.body_size or args.line_spacing):
        sroot = etree.fromstring(data["word/styles.xml"])
        stats["styles"] = body_defaults(sroot, args.body_size, args.line_spacing)
        data["word/styles.xml"] = etree.tostring(
            sroot, xml_declaration=True, encoding="UTF-8", standalone=True
        )

    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for name in order:
            zout.writestr(name, data[name])
        if footer_added:
            zout.writestr("word/footer1.xml", FOOTER_XML)

    shutil.move(tmp, dst)
    print(
        f"{dst}  标签 {stats['labels']}，题目 {stats['titles']}，题注分隔 {stats['captions']}，"
        f"标题编号 {stats['heads']}，首行缩进 {stats['indent']}，"
        f"三线表 {stats['tables']}，页码 {'有' if footer_added else '无'}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
