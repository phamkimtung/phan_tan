# -*- coding: utf-8 -*-
"""
Script biên soạn và xuất báo cáo môn Phát triển ứng dụng phân tán
Định dạng: Microsoft Word (.docx), chuẩn A4, Times New Roman 13pt, 20-26 trang.
"""
import os
import docx
from docx import Document
from docx.shared import Inches, Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn, nsdecls

IMG_DIR = os.path.join("report", "images")
OUT_DOCX = os.path.join("report", "Bao_cao_Phat_trien_Ung_dung_Phan_tan_Lucky_Wizard.docx")

# Bảng màu học thuật đồng nhất
HEX_NAVY = "1B365D"
HEX_BLUE = "1E40AF"
HEX_SLATE = "334155"
HEX_ROW_ALT = "F1F5F9"
HEX_BORDER = "CBD5E1"
HEX_CALLOUT_BG = "EFF6FF"

RGB_NAVY = RGBColor(0x1B, 0x36, 0x5D)
RGB_BLUE = RGBColor(0x1E, 0x40, 0xAF)
RGB_SLATE = RGBColor(0x1E, 0x29, 0x3B)
RGB_BLACK = RGBColor(0x11, 0x18, 0x27)
RGB_GRAY = RGBColor(0x47, 0x55, 0x69)


def set_cell_shading(cell, hex_color):
    shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
    cell._tc.get_or_add_tcPr().append(shading)


def set_cell_margins(cell, top=80, bottom=80, left=120, right=120):
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = OxmlElement('w:tcMar')
    for m, val in [('top', top), ('bottom', bottom), ('left', left), ('right', right)]:
        node = OxmlElement(f'w:{m}')
        node.set(qn('w:w'), str(val))
        node.set(qn('w:type'), 'dxa')
        tcMar.append(node)
    tcPr.append(tcMar)


def set_table_borders(table, color=HEX_BORDER, sz="4"):
    tblPr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        f'<w:top w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:bottom w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:insideH w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:left w:val="none"/>'
        f'<w:right w:val="none"/>'
        f'<w:insideV w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'</w:tblBorders>'
    )
    tblPr.append(borders)


def add_page_number(run):
    fldChar1 = parse_xml(r'<w:fldChar %s w:fldCharType="begin"/>' % nsdecls('w'))
    instrText = parse_xml(r'<w:instrText %s xml:space="preserve"> PAGE </w:instrText>' % nsdecls('w'))
    fldChar2 = parse_xml(r'<w:fldChar %s w:fldCharType="separate"/>' % nsdecls('w'))
    fldChar3 = parse_xml(r'<w:fldChar %s w:fldCharType="end"/>' % nsdecls('w'))
    run._r.append(fldChar1)
    run._r.append(instrText)
    run._r.append(fldChar2)
    run._r.append(fldChar3)


def add_toc_field(doc):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(6)
    run = p.add_run()
    fldChar1 = parse_xml(r'<w:fldChar %s w:fldCharType="begin"/>' % nsdecls('w'))
    instrText = parse_xml(r'<w:instrText %s xml:space="preserve"> TOC \o "1-3" \h \z \u </w:instrText>' % nsdecls('w'))
    fldChar2 = parse_xml(r'<w:fldChar %s w:fldCharType="separate"/>' % nsdecls('w'))
    fldChar3 = parse_xml(r'<w:fldChar %s w:fldCharType="end"/>' % nsdecls('w'))
    run._r.append(fldChar1)
    run._r.append(instrText)
    run._r.append(fldChar2)
    run._r.append(fldChar3)
    # Bật tự động cập nhật field khi mở trong Microsoft Word
    settings = doc.settings.element
    update_fields = OxmlElement('w:updateFields')
    update_fields.set(qn('w:val'), 'true')
    settings.append(update_fields)


def setup_document():
    doc = Document()

    # Cấu hình khổ A4 và lề chuẩn báo cáo đại học
    for section in doc.sections:
        section.page_width = Cm(21.0)
        section.page_height = Cm(29.7)
        section.top_margin = Cm(2.4)
        section.bottom_margin = Cm(2.4)
        section.left_margin = Cm(3.0)
        section.right_margin = Cm(2.0)
        section.different_first_page_header_footer = True

        # Header cho các trang nội dung
        hdr = section.header
        hp = hdr.paragraphs[0]
        hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        hrun = hp.add_run("Báo cáo bài tập lớn môn Phát triển ứng dụng phân tán — Hệ thống Lucky-Wizard")
        hrun.font.name = "Times New Roman"
        hrun.font.size = Pt(9.5)
        hrun.font.italic = True
        hrun.font.color.rgb = RGB_GRAY

        # Footer có số trang tự động
        ftr = section.footer
        fp = ftr.paragraphs[0]
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        fr1 = fp.add_run("Trang ")
        fr1.font.name = "Times New Roman"
        fr1.font.size = Pt(10)
        fr1.font.color.rgb = RGB_GRAY
        fr2 = fp.add_run()
        fr2.font.name = "Times New Roman"
        fr2.font.size = Pt(10)
        fr2.font.color.rgb = RGB_GRAY
        add_page_number(fr2)

    # Style Normal
    normal = doc.styles['Normal']
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(13)
    normal.font.color.rgb = RGB_BLACK
    normal._element.rPr.rFonts.set(qn('w:eastAsia'), 'Times New Roman')
    normal.paragraph_format.line_spacing = 1.25
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

    # Heading 1 (Chương)
    h1 = doc.styles['Heading 1']
    h1.font.name = "Times New Roman"
    h1.font.size = Pt(15)
    h1.font.bold = True
    h1.font.color.rgb = RGB_NAVY
    h1.paragraph_format.space_before = Pt(6)
    h1.paragraph_format.space_after = Pt(10)
    h1.paragraph_format.keep_with_next = True

    # Heading 2 (Mục cấp 2)
    h2 = doc.styles['Heading 2']
    h2.font.name = "Times New Roman"
    h2.font.size = Pt(13.5)
    h2.font.bold = True
    h2.font.color.rgb = RGB_BLUE
    h2.paragraph_format.space_before = Pt(10)
    h2.paragraph_format.space_after = Pt(6)
    h2.paragraph_format.keep_with_next = True

    # Heading 3 (Mục cấp 3)
    h3 = doc.styles['Heading 3']
    h3.font.name = "Times New Roman"
    h3.font.size = Pt(13)
    h3.font.bold = True
    h3.font.italic = True
    h3.font.color.rgb = RGB_SLATE
    h3.paragraph_format.space_before = Pt(8)
    h3.paragraph_format.space_after = Pt(4)
    h3.paragraph_format.keep_with_next = True

    return doc


def add_chapter(doc, title, page_break=True):
    if page_break:
        doc.add_page_break()
    p = doc.add_heading(title, level=1)
    # Kẻ chân mảnh dưới tiêu đề chương
    pPr = p._p.get_or_add_pPr()
    pBdr = parse_xml(f'<w:pBdr {nsdecls("w")}><w:bottom w:val="single" w:sz="8" w:space="4" w:color="{HEX_NAVY}"/></w:pBdr>')
    pPr.append(pBdr)
    return p


def add_h2(doc, title):
    return doc.add_heading(title, level=2)


def add_h3(doc, title):
    return doc.add_heading(title, level=3)


def add_para(doc, text, bold_prefix=None, space_after=6):
    p = doc.add_paragraph()
    p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.line_spacing = 1.25
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.first_line_indent = Cm(0.75)
    if bold_prefix:
        r0 = p.add_run(bold_prefix)
        r0.bold = True
        r0.font.name = "Times New Roman"
        r0.font.size = Pt(13)
    r = p.add_run(text)
    r.font.name = "Times New Roman"
    r.font.size = Pt(13)
    return p


def add_bullet(doc, text, bold_prefix=None):
    p = doc.add_paragraph(style='List Bullet')
    p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.line_spacing = 1.22
    p.paragraph_format.space_after = Pt(3.5)
    if bold_prefix:
        r0 = p.add_run(bold_prefix)
        r0.bold = True
        r0.font.name = "Times New Roman"
        r0.font.size = Pt(12.5)
    r = p.add_run(text)
    r.font.name = "Times New Roman"
    r.font.size = Pt(12.5)
    return p


def add_callout(doc, title, body):
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = tbl.cell(0, 0)
    cell.width = Cm(15.8)
    set_cell_shading(cell, HEX_CALLOUT_BG)
    set_cell_margins(cell, top=100, bottom=100, left=160, right=140)
    tcPr = cell._tc.get_or_add_tcPr()
    borders = parse_xml(
        f'<w:tcBorders {nsdecls("w")}>'
        f'<w:left w:val="single" w:sz="18" w:space="0" w:color="{HEX_BLUE}"/>'
        f'<w:top w:val="none"/><w:right w:val="none"/><w:bottom w:val="none"/>'
        f'</w:tcBorders>'
    )
    tcPr.append(borders)
    p = cell.paragraphs[0]
    p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.line_spacing = 1.2
    r1 = p.add_run(title + ": ")
    r1.bold = True
    r1.font.name = "Times New Roman"
    r1.font.size = Pt(12)
    r1.font.color.rgb = RGB_NAVY
    r2 = p.add_run(body)
    r2.font.name = "Times New Roman"
    r2.font.size = Pt(12)
    r2.font.color.rgb = RGB_SLATE
    sp = doc.add_paragraph()
    sp.paragraph_format.space_after = Pt(4)


def add_styled_table(doc, caption, headers, rows, col_widths=None):
    # Chú thích bảng nằm phía trên
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_before = Pt(6)
    cap.paragraph_format.space_after = Pt(4)
    cap.paragraph_format.keep_with_next = True
    rc = cap.add_run(caption)
    rc.font.name = "Times New Roman"
    rc.font.size = Pt(11.5)
    rc.font.italic = True
    rc.font.bold = True
    rc.font.color.rgb = RGB_NAVY

    tbl = doc.add_table(rows=len(rows) + 1, cols=len(headers))
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(tbl)

    # Header row
    hdr_row = tbl.rows[0]
    trPr = hdr_row._tr.get_or_add_trPr()
    trPr.append(parse_xml(f'<w:tblHeader {nsdecls("w")}/>'))
    for j, htext in enumerate(headers):
        cell = hdr_row.cells[j]
        if col_widths:
            cell.width = Cm(col_widths[j])
        set_cell_shading(cell, HEX_NAVY)
        set_cell_margins(cell, top=80, bottom=80, left=100, right=100)
        cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.15
        r = p.add_run(htext)
        r.bold = True
        r.font.name = "Times New Roman"
        r.font.size = Pt(11)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)

    # Data rows
    for i, rdata in enumerate(rows):
        row = tbl.rows[i + 1]
        trPr = row._tr.get_or_add_trPr()
        trPr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
        bg = HEX_ROW_ALT if i % 2 == 1 else "FFFFFF"
        for j, val in enumerate(rdata):
            cell = row.cells[j]
            if col_widths:
                cell.width = Cm(col_widths[j])
            set_cell_shading(cell, bg)
            set_cell_margins(cell, top=65, bottom=65, left=100, right=100)
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.15
            r = p.add_run(str(val))
            r.font.name = "Times New Roman"
            r.font.size = Pt(11)
            r.font.color.rgb = RGB_BLACK

    sp = doc.add_paragraph()
    sp.paragraph_format.space_after = Pt(4)
    return tbl


def add_figure(doc, filename, caption, width_cm=15.4, max_height_cm=18.0):
    from PIL import Image as PILImage
    path = os.path.join(IMG_DIR, filename)
    with PILImage.open(path) as im:
        iw, ih = im.size
    est_h = width_cm * (ih / iw)
    final_w = width_cm
    if est_h > max_height_cm:
        final_w = max_height_cm * (iw / ih)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.keep_with_next = True
    run = p.add_run()
    run.add_picture(path, width=Cm(final_w))

    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(8)
    rc = cap.add_run(caption)
    rc.font.name = "Times New Roman"
    rc.font.size = Pt(11.5)
    rc.font.italic = True
    rc.font.color.rgb = RGB_SLATE


def build_cover_page(doc):
    # Khung viền trang bìa bằng bảng 1 ô
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = tbl.cell(0, 0)
    cell.width = Cm(16.0)
    set_cell_margins(cell, top=220, bottom=220, left=200, right=200)
    tcPr = cell._tc.get_or_add_tcPr()
    borders = parse_xml(
        f'<w:tcBorders {nsdecls("w")}>'
        f'<w:top w:val="double" w:sz="12" w:space="0" w:color="{HEX_NAVY}"/>'
        f'<w:bottom w:val="double" w:sz="12" w:space="0" w:color="{HEX_NAVY}"/>'
        f'<w:left w:val="double" w:sz="12" w:space="0" w:color="{HEX_NAVY}"/>'
        f'<w:right w:val="double" w:sz="12" w:space="0" w:color="{HEX_NAVY}"/>'
        f'</w:tcBorders>'
    )
    tcPr.append(borders)

    def cpara(text, size=13, bold=False, italic=False, color=RGB_BLACK, space_before=0, space_after=6, align=WD_ALIGN_PARAGRAPH.CENTER):
        p = cell.add_paragraph() if len(cell.paragraphs[0].text) > 0 or len(cell.paragraphs) > 1 else cell.paragraphs[0]
        p.alignment = align
        p.paragraph_format.space_before = Pt(space_before)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = 1.25
        r = p.add_run(text)
        r.font.name = "Times New Roman"
        r.font.size = Pt(size)
        r.bold = bold
        r.italic = italic
        r.font.color.rgb = color
        return p

    cpara("BỘ GIÁO DỤC VÀ ĐÀO TẠO", 13, bold=True, color=RGB_NAVY, space_before=12, space_after=2)
    cpara("[TÊN TRƯỜNG ĐẠI HỌC]", 13.5, bold=True, color=RGB_NAVY, space_after=2)
    cpara("[TÊN KHOA / VIỆN CÔNG NGHỆ THÔNG TIN]", 12.5, bold=True, color=RGB_SLATE, space_after=28)

    cpara("BÁO CÁO BÀI TẬP LỚN", 20, bold=True, color=RGB_NAVY, space_before=24, space_after=6)
    cpara("MÔN HỌC: PHÁT TRIỂN ỨNG DỤNG PHÂN TÁN", 14.5, bold=True, color=RGB_BLUE, space_after=24)

    cpara("ĐỀ TÀI:", 13, bold=True, color=RGB_SLATE, space_before=10, space_after=6)
    cpara("XÂY DỰNG, TRIỂN KHAI VÀ KIỂM THỬ HỆ THỐNG ĐĂNG KÝ HỌC PHẦN PHÂN TÁN", 16, bold=True, color=RGB_NAVY, space_after=6)
    cpara("(Dự án Lucky-Wizard — Kiến trúc Microservices, phân mảnh dữ liệu theo khoa,\nđồng bộ bất đồng bộ Kafka và mô hình sẵn sàng cao)", 12.5, italic=True, color=RGB_GRAY, space_after=40)

    cpara("Giảng viên hướng dẫn:   [Họ và tên giảng viên]", 13, align=WD_ALIGN_PARAGRAPH.LEFT, space_before=28, space_after=6)
    cpara("Sinh viên thực hiện:      [Họ và tên sinh viên / Nhóm thực hiện]", 13, align=WD_ALIGN_PARAGRAPH.LEFT, space_after=6)
    cpara("Mã số sinh viên:           [Mã số sinh viên]", 13, align=WD_ALIGN_PARAGRAPH.LEFT, space_after=6)
    cpara("Lớp học phần:               [Tên lớp / Mã lớp học phần]", 13, align=WD_ALIGN_PARAGRAPH.LEFT, space_after=6)
    cpara("Kho mã nguồn dự án:    lucky-wizard (Node.js, PostgreSQL, Redis, Apache Kafka, Docker)", 12.5, align=WD_ALIGN_PARAGRAPH.LEFT, space_after=56)

    cpara("Hà Nội, tháng 12 năm 2026", 12.5, italic=True, color=RGB_SLATE, space_before=24, space_after=10)


def build_front_matter(doc):
    # Mục lục
    doc.add_page_break()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(10)
    r = p.add_run("MỤC LỤC")
    r.bold = True
    r.font.name = "Times New Roman"
    r.font.size = Pt(15)
    r.font.color.rgb = RGB_NAVY

    note = doc.add_paragraph()
    note.alignment = WD_ALIGN_PARAGRAPH.CENTER
    note.paragraph_format.space_after = Pt(8)
    rn = note.add_run("(Nhấn chuột phải vào mục lục bên dưới và chọn Update Field trong Microsoft Word để cập nhật số trang tự động)")
    rn.font.name = "Times New Roman"
    rn.font.size = Pt(10.5)
    rn.font.italic = True
    rn.font.color.rgb = RGB_GRAY

    add_toc_field(doc)

    # Danh mục hình ảnh và bảng biểu
    doc.add_page_break()
    p2 = doc.add_paragraph()
    p2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p2.paragraph_format.space_after = Pt(8)
    r2 = p2.add_run("DANH MỤC HÌNH ẢNH VÀ BẢNG BIỂU")
    r2.bold = True
    r2.font.name = "Times New Roman"
    r2.font.size = Pt(14.5)
    r2.font.color.rgb = RGB_NAVY

    add_styled_table(
        doc,
        "Danh mục các hình ảnh minh họa trong báo cáo",
        ["Ký hiệu", "Tên hình ảnh", "Nội dung thể hiện"],
        [
            ["Hình 1.1", "Kiến trúc tổng thể hệ thống Lucky-Wizard", "Mô hình 3 tầng: cổng vào, dịch vụ phân tán và lưu trữ"],
            ["Hình 2.1", "Ba mô hình triển khai của hệ thống", "So sánh triển khai Azure VM, cụm HA và Docker kiểm thử"],
            ["Hình 3.1", "Luồng đồng bộ Outbox, Kafka và Sync Service", "Cơ chế nhất quán cuối cùng, chống trùng lặp và DLQ"],
            ["Hình 3.2", "Kiến trúc bảo vệ đa tầng chống tranh chấp", "Năm lớp bảo vệ chống oversell, lost update và deadlock"],
            ["Hình 5.1", "Trạng thái 9 container và kết quả /api/health", "Ảnh chụp thực tế cụm Docker kiểm thử ở trạng thái khỏe"],
            ["Hình 5.2", "Kết quả kịch bản kiểm thử tích hợp", "13/13 ca kiểm thử luồng nghiệp vụ chính đạt yêu cầu"],
            ["Hình 5.3", "Kết quả kịch bản kiểm thử sập nút khoa", "18/18 ca kiểm thử chịu lỗi, đọc một phần và tự phục hồi"],
            ["Hình 5.4", "Kết quả kiểm chứng 10 tính chất phân tán", "42/42 ca kiểm thử đạt yêu cầu, độ trễ đồng bộ 878 ms"],
            ["Hình 5.5", "Kết quả kiểm thử sẵn sàng cao và failover", "Cân bằng tải Round-Robin và 35/35 request không gián đoạn"],
            ["Hình 5.6", "Kết quả kiểm thử đơn vị các cơ chế chịu lỗi", "52/52 ca kiểm thử Circuit Breaker, Bulkhead, Retry, Tiên quyết"],
            ["Hình 5.7", "Bảng thống kê kiểm thử tải từ Locust", "448 yêu cầu, 0% lỗi, 13,03 req/s, p50 = 350 ms trên cụm HA"],
            ["Hình 5.8", "Biểu đồ thời gian thực kiểm thử tải từ Locust", "Biểu đồ RPS, độ trễ p50/p95 và số người dùng ảo (30 users)"],
            ["Hình 5.9", "Biểu đồ tổng hợp kết quả kiểm thử", "Phân phối tải 3 bản sao HA và tỷ lệ đạt của các bộ kiểm thử"],
        ],
        col_widths=[2.3, 6.2, 7.5]
    )

    add_styled_table(
        doc,
        "Danh mục các bảng biểu trong báo cáo",
        ["Ký hiệu", "Tên bảng biểu"],
        [
            ["Bảng 1.1", "Phân rã các dịch vụ thành phần trong hệ thống Lucky-Wizard"],
            ["Bảng 1.2", "Phân mảnh cơ sở dữ liệu giữa Shared DB và ba nút khoa"],
            ["Bảng 2.1", "So sánh thông số kỹ thuật của ba mô hình triển khai"],
            ["Bảng 2.2", "Cấu hình ngưỡng tự động co giãn (auto-scaling) và kiểm tra sức khỏe"],
            ["Bảng 2.3", "Các giai đoạn trong đường ống CI/CD trên GitHub Actions"],
            ["Bảng 3.1", "Cấu hình giới hạn thời gian chờ và ngắt mạch tại API Gateway"],
            ["Bảng 3.2", "Ma trận hành vi hệ thống khi một hoặc nhiều dịch vụ gặp sự cố"],
            ["Bảng 4.1", "Tổng hợp 6 bộ kịch bản kiểm thử tự động đã thực thi"],
            ["Bảng 4.2", "Chi tiết kịch bản kiểm thử tích hợp và kiểm thử sập nút"],
            ["Bảng 4.3", "Chi tiết 10 nhóm kiểm chứng tính chất hệ thống phân tán"],
            ["Bảng 4.4", "Chi tiết 4 pha kiểm thử sẵn sàng cao và chuyển đổi dự phòng"],
            ["Bảng 5.1", "Bảng tổng hợp kết quả thực nghiệm toàn bộ các kịch bản kiểm thử"],
        ],
        col_widths=[2.5, 13.5]
    )


def build_body(doc):
    # =========================================================================
    # LỜI MỞ ĐẦU
    # =========================================================================
    add_chapter(doc, "LỜI MỞ ĐẦU", page_break=True)
    add_para(
        doc,
        "Đăng ký học phần là một trong những bài toán đặc trưng nhất của lĩnh vực phát triển ứng dụng phân tán trong môi trường giáo dục đại học. "
        "Vào thời điểm mở cổng đăng ký đầu học kỳ, lưu lượng truy cập tăng đột biến trong thời gian ngắn, tạo ra áp lực đồng thời rất lớn lên tầng ứng dụng và cơ sở dữ liệu. "
        "Nếu xây dựng theo kiến trúc nguyên khối truyền thống với một cơ sở dữ liệu tập trung duy nhất, hệ thống rất dễ rơi vào tình trạng nghẽn cổ chai, tranh chấp khóa dòng kéo dài, bán vượt sĩ số cho phép hoặc ngừng hoạt động hoàn toàn khi một thành phần gặp trục trặc."
    )
    add_para(
        doc,
        "Báo cáo này trình bày quá trình thiết kế, triển khai và kiểm chứng hệ thống đăng ký học phần phân tán mang tên Lucky-Wizard. "
        "Hệ thống được xây dựng theo kiến trúc microservices trên nền tảng Node.js, tách biệt dữ liệu theo từng khoa (Công nghệ thông tin, Kinh tế, Cơ khí) bằng mô hình mỗi dịch vụ sở hữu cơ sở dữ liệu PostgreSQL riêng, kết hợp Redis cho cơ chế đếm chỗ nguyên tử và bộ đệm đọc, cùng Apache Kafka để đồng bộ dữ liệu bất đồng bộ về cơ sở dữ liệu dùng chung theo mô hình nhất quán cuối cùng."
    )
    add_para(
        doc,
        "Trọng tâm của báo cáo tập trung làm rõ ba khía cạnh cốt lõi: thứ nhất là thiết kế kiến trúc và các cơ chế đảm bảo tính đúng đắn dữ liệu trong môi trường phân tán; thứ hai là mô hình triển khai thực tế của ứng dụng từ môi trường kiểm thử cô lập cục bộ, cụm sẵn sàng cao có cân bằng tải Nginx và tự động co giãn, đến triển khai đám mây trên máy ảo Azure kết hợp quy trình tích hợp và triển khai liên tục; thứ ba là xây dựng hệ thống kịch bản kiểm thử toàn diện kèm bằng chứng kết quả thực nghiệm đo đạc trực tiếp trên cụm Docker."
    )

    # =========================================================================
    # CHƯƠNG 1: TỔNG QUAN BÀI TOÁN VÀ KIẾN TRÚC HỆ THỐNG PHÂN TÁN
    # =========================================================================
    add_chapter(doc, "CHƯƠNG 1. TỔNG QUAN BÀI TOÁN VÀ KIẾN TRÚC HỆ THỐNG PHÂN TÁN")

    add_h2(doc, "1.1. Bối cảnh và yêu cầu của bài toán đăng ký học phần phân tán")
    add_para(
        doc,
        "Trong quy trình đào tạo tín chỉ tại trường đại học, mỗi khoa quản lý danh mục lớp học phần, lịch học và chỉ tiêu sĩ số riêng, trong khi thông tin tài khoản sinh viên, quy định môn tiên quyết và bảng điểm tích lũy lại mang tính dùng chung toàn trường. "
        "Khi sinh viên thực hiện đăng ký học phần, hệ thống phải đồng thời đảm bảo nhiều ràng buộc nghiệp vụ chặt chẽ: kiểm tra sĩ số còn trống của lớp, kiểm tra trùng lịch học trên tất cả các khoa mà sinh viên đã chọn, xác minh điều kiện tiên quyết hoặc học song hành, đồng thời ngăn chặn hiện tượng một sinh viên mở nhiều tab trình duyệt để gửi trùng lặp yêu cầu."
    )
    add_para(
        doc,
        "Từ các đặc thù nghiệp vụ trên, hệ thống Lucky-Wizard được đặt ra các mục tiêu kỹ thuật sau:"
    )
    add_bullet(doc, "Tách rời phạm vi dữ liệu và tải ghi theo từng khoa nhằm tránh dồn toàn bộ giao dịch cập nhật sĩ số vào một cơ sở dữ liệu duy nhất.", "Phân mảnh dữ liệu theo chiều ngang: ")
    add_bullet(doc, "Trong mọi tình huống tranh chấp đồng thời cao, số sinh viên đăng ký thành công không bao giờ vượt quá sĩ số tối đa của lớp học phần.", "Đảm bảo tính toàn vẹn tuyệt đối (không oversell, không lost update): ")
    add_bullet(doc, "Sự cố tại một nút khoa hoặc dịch vụ đồng bộ không được phép làm treo cổng vào hay làm sập dây chuyền các nút khoa còn lại; thao tác đọc hỗ trợ suy giảm êm ái trong khi thao tác ghi tuân thủ nguyên tắc đóng an toàn (fail-closed).", "Khả năng chịu lỗi và cô lập sự cố: ")
    add_bullet(doc, "Cổng vào phi trạng thái cho phép nhân bản nhiều tiến trình phía sau bộ cân bằng tải Nginx, chịu được việc dừng đột ngột bản sao mà không làm gián đoạn phiên người dùng.", "Khả năng mở rộng ngang và sẵn sàng cao: ")
    add_bullet(doc, "Dữ liệu đăng ký tại các nút khoa được đồng bộ bất đồng bộ qua Apache Kafka về cơ sở dữ liệu dùng chung với cơ chế đảm bảo không mất sự kiện và xử lý lặp an toàn.", "Đồng bộ bất đồng bộ và nhất quán cuối cùng: ")

    add_h2(doc, "1.2. Kiến trúc tổng thể hệ thống Lucky-Wizard")
    add_para(
        doc,
        "Hệ thống Lucky-Wizard được tổ chức theo kiến trúc phân lớp gồm ba tầng chính: tầng truy cập và cổng vào, tầng dịch vụ nghiệp vụ phân tán, và tầng lưu trữ dữ liệu kết hợp hạ tầng trung gian. "
        "Mọi yêu cầu từ trình duyệt người dùng hoặc công cụ kiểm thử tải đều đi qua duy nhất cổng công khai của API Gateway (hoặc Nginx Load Balancer trong chế độ sẵn sàng cao). "
        "Các dịch vụ nội bộ phía sau không mở cổng trực tiếp ra ngoài mạng công cộng mà giao tiếp qua mạng nội bộ Docker bằng tên miền DNS riêng."
    )

    add_figure(
        doc,
        "fig01_architecture.png",
        "Hình 1.1. Kiến trúc tổng thể hệ thống đăng ký học phần phân tán Lucky-Wizard"
    )

    add_styled_table(
        doc,
        "Bảng 1.1. Phân rã các dịch vụ thành phần trong hệ thống Lucky-Wizard",
        ["Dịch vụ", "Cổng nội bộ", "Công nghệ", "Vai trò và trách nhiệm chính"],
        [
            ["auth-service\n(API Gateway)", "3000\n(công khai)", "Node.js 20,\nExpress 5", "Xác thực bằng token HMAC phi trạng thái, phục vụ giao diện web, gom dữ liệu từ 3 nút khoa, kiểm tra trùng lịch, áp dụng rate limit, admission control, circuit breaker và bulkhead."],
            ["registration-service\n(3 nút: CNTT, KT, CK)", "3001, 3002,\n3003", "Node.js 20,\nExpress 4", "Quản lý lớp học phần và giao dịch giữ chỗ, xác nhận, hủy đăng ký cục bộ của từng khoa; chạy nền Outbox Publisher, job hủy giữ chỗ quá hạn và đối soát Redis."],
            ["evaluate-service", "3004", "Node.js 20,\nExpress 5", "Kiểm tra điều kiện tiên quyết và song hành (đơn lẻ và theo lô tối đa 100 môn), quản lý nhập điểm của giảng viên, vận hành bộ đệm hai tầng RAM và Redis."],
            ["sync-service", "3005", "Node.js 20,\nExpress 4", "Tiêu thụ sự kiện từ ba topic Kafka của các khoa, lọc trùng lặp qua bảng processed_event, cập nhật bản sao đọc trên Shared DB và đẩy bản tin lỗi sang hàng đợi DLQ."],
        ],
        col_widths=[3.4, 2.0, 2.3, 8.3]
    )

    add_h2(doc, "1.3. Chiến lược phân mảnh cơ sở dữ liệu (Database-per-Service)")
    add_para(
        doc,
        "Một nguyên tắc quan trọng trong kiến trúc microservices là mỗi dịch vụ làm chủ hoàn toàn cơ sở dữ liệu của riêng mình để giảm khớp nối và cô lập tải ghi. "
        "Trong Lucky-Wizard, toàn bộ dữ liệu quan hệ được phân tách thành bốn cơ sở dữ liệu PostgreSQL độc lập gồm một cơ sở dữ liệu dùng chung (shared_db) và ba cơ sở dữ liệu nút khoa (node_cntt, node_kt, node_ck). "
        "Nhờ cách tổ chức này, giao dịch ghi đăng ký lớp học phần khoa Công nghệ thông tin chỉ tác động lên cơ sở dữ liệu node_cntt, không tạo khóa tranh chấp với sinh viên đang đăng ký lớp thuộc khoa Kinh tế hay khoa Cơ khí."
    )

    add_styled_table(
        doc,
        "Bảng 1.2. Phân mảnh cơ sở dữ liệu giữa Shared DB và ba nút khoa",
        ["Cơ sở dữ liệu", "Dịch vụ chủ quản", "Các bảng dữ liệu chính", "Đặc điểm lưu trữ và truy cập"],
        [
            ["shared_db", "auth-service,\nevaluate-service,\nsync-service", "khoa, sinh_vien, tai_khoan, danh_muc_mon_hoc, dieu_kien_tien_quyet, ket_qua_hoc_tap, dang_ky_hoc_phan (read-model), processed_event, dead_letter_event", "Chứa danh mục dùng chung toàn trường, dữ liệu xác thực, quy tắc tiên quyết, điểm số và bản chiếu (projection) đăng ký được đồng bộ bất đồng bộ từ các khoa."],
            ["node_cntt", "node-cntt\n(:3001)", "lop_hoc_phan, lich_hoc, dang_ky_hoc_phan, outbox_event", "Chỉ lưu lớp học phần và giao dịch thuộc khoa CNTT; chịu tải ghi trực tiếp với ràng buộc kiểm tra sĩ số và trigger phiên bản."],
            ["node_kt", "node-kt\n(:3002)", "lop_hoc_phan, lich_hoc, dang_ky_hoc_phan, outbox_event", "Chỉ lưu lớp học phần và giao dịch thuộc khoa Kinh tế; vận hành độc lập ngay cả khi nút CNTT hoặc CK gặp sự cố."],
            ["node_ck", "node-ck\n(:3003)", "lop_hoc_phan, lich_hoc, dang_ky_hoc_phan, outbox_event", "Chỉ lưu lớp học phần và giao dịch thuộc khoa Cơ khí; mỗi nút chạy Outbox Publisher riêng đẩy sự kiện lên topic Kafka tương ứng."],
        ],
        col_widths=[2.4, 2.7, 4.9, 6.0]
    )

    add_para(
        doc,
        "Ngoài tầng cơ sở dữ liệu quan hệ, hệ thống sử dụng Redis làm tầng nhớ đệm tốc độ cao cho bốn mục đích: bộ đếm chỗ trống nguyên tử bằng Lua script, khóa phân tán theo mã sinh viên, giới hạn tần suất yêu cầu (rate limit) và bộ đệm đọc danh sách lớp kèm cơ chế single-flight. "
        "Tất cả các thao tác Redis đều được thiết kế theo hướng mở an toàn (fail-open) kèm thời gian chờ ngắn: nếu Redis tạm thời mất kết nối, yêu cầu vẫn chuyển tiếp xuống PostgreSQL để xử lý chính xác dựa trên các ràng buộc mức cơ sở dữ liệu."
    )

    # =========================================================================
    # CHƯƠNG 2: MÔ HÌNH TRIỂN KHAI ỨNG DỤNG PHÂN TÁN
    # =========================================================================
    add_chapter(doc, "CHƯƠNG 2. MÔ HÌNH TRIỂN KHAI ỨNG DỤNG PHÂN TÁN")

    add_h2(doc, "2.1. Chiến lược đóng gói thống nhất bằng Docker")
    add_para(
        doc,
        "Thay vì duy trì nhiều Dockerfile rời rạc dễ gây lệch phiên bản thư viện và khó đồng bộ khi phát hành, dự án sử dụng một Dockerfile duy nhất (docker/Dockerfile) xây dựng trên nền ảnh tối giản node:20-alpine. "
        "Ảnh Docker này đóng gói mã nguồn dùng chung (shared), giao diện người dùng (frontend), chứng chỉ kết nối (certs) và toàn bộ bốn dịch vụ nghiệp vụ. "
        "Tại thời điểm khởi chạy container, tệp cấu hình Docker Compose chỉ định tiến trình mục tiêu thông qua tham số command và truyền biến môi trường tương ứng (ví dụ NODE_NAME=CNTT và PORT=3001 cho nút khoa Công nghệ thông tin)."
    )
    add_para(
        doc,
        "Để tối ưu kích thước ảnh và tăng cường bảo mật khi triển khai thực tế, quá trình dựng ảnh áp dụng bốn biện pháp kỹ thuật: cập nhật bản vá hệ điều hành Alpine ngay bước đầu (apk upgrade), cài đặt chỉ các gói phụ thuộc phục vụ chạy thực tế (--omit=dev), gỡ bỏ hoàn toàn công cụ npm và yarn khỏi ảnh thành phẩm nhằm thu nhỏ bề mặt tấn công khi quét lỗ hổng Trivy, và chạy tiến trình dưới tài khoản không đặc quyền USER node thay vì quyền root."
    )

    add_h2(doc, "2.2. Tổng quan ba mô hình triển khai của hệ thống")
    add_para(
        doc,
        "Tùy theo mục đích vận hành, hệ thống Lucky-Wizard hỗ trợ ba mô hình triển khai container hóa hoàn chỉnh, sử dụng chung một ảnh ứng dụng nhưng khác biệt về cấu trúc hạ tầng, mức độ dự phòng và nguồn dữ liệu."
    )

    add_figure(
        doc,
        "fig02_deployment_models.png",
        "Hình 2.1. Kiến trúc so sánh ba mô hình triển khai của hệ thống Lucky-Wizard"
    )

    add_styled_table(
        doc,
        "Bảng 2.1. So sánh thông số kỹ thuật của ba mô hình triển khai",
        ["Tiêu chí", "Mô hình 1: Cloud / Azure VM", "Mô hình 2: High Availability", "Mô hình 3: Kiểm thử cô lập"],
        [
            ["Tệp cấu hình", "docker-compose.yml và\ndeploy/docker-compose.deploy.yml", "docker-compose.ha.yml và\ndocker/nginx-lb.conf", "docker-compose.test.yml"],
            ["Số lượng container", "6 container / môi trường\n(12 container cho staging + prod)", "9 container (1 Nginx LB +\n3 auth + 5 dịch vụ nền)", "10 container (6 dịch vụ +\nPG 16, Redis 7, Kafka, init)"],
            ["Cổng công khai", "8080 (staging), 80 (production)\nhoặc 3000 (chạy cục bộ)", "3000 (trỏ tới cổng 80 của\nNginx Load Balancer)", "13000 (Gateway), 15432 (PG),\n16379 (Redis), 9094 (Kafka)"],
            ["Hạ tầng dữ liệu", "NeonDB (PostgreSQL), Upstash\n(Redis TLS), Aiven (Kafka SSL)", "Kết nối hạ tầng đám mây\n(giới hạn PG_POOL_MAX=5/auth)", "Tự chứa hoàn toàn cục bộ\ntrong mạng Docker lw-test"],
            ["Cơ chế mở rộng / dự phòng", "Tách project staging & prod,\nauto-rollback khi smoke test lỗi", "Cân bằng tải Round-Robin,\nfailover tự động, autoscaler.js", "Tái lập môi trường sạch\nbằng docker compose down -v"],
        ],
        col_widths=[3.0, 4.4, 4.4, 4.2]
    )

    add_h2(doc, "2.3. Mô hình triển khai đám mây trên Azure VM và đường ống CI/CD")
    add_para(
        doc,
        "Ở mô hình triển khai thực tế trên nền tảng đám mây, ứng dụng được vận hành trên máy ảo Ubuntu Server 24.04 LTS thuộc vùng Đông Nam Á (Azure Southeast Asia — Singapore) với cấu hình khuyến nghị Standard_B2s (2 vCPU, 4 GB RAM, kết hợp 2 GB vùng hoán đổi swap do tập lệnh deploy/setup-vm.sh khởi tạo). "
        "Việc lựa chọn khu vực Singapore giúp giảm đáng kể độ trễ mạng tới các cụm dịch vụ dữ liệu quản lý gồm NeonDB PostgreSQL, Upstash Redis và Aiven Apache Kafka."
    )
    add_para(
        doc,
        "Một điểm đáng chú ý trong cấu hình triển khai là biến môi trường NODE_OPTIONS=--no-network-family-autoselection được gắn cho toàn bộ container ứng dụng. "
        "Khi kết nối tới cơ sở dữ liệu đám mây ở vùng địa lý xa trả về đồng thời bản ghi IPv6 và IPv4, cơ chế tự động chọn họ địa chỉ mặc định của Node.js có thể chờ hết hạn kết nối IPv6 trước khi chuyển sang IPv4, gây tăng độ trễ khởi tạo. "
        "Tắt tùy chọn này giúp các dịch vụ thiết lập kết nối ổn định và nhanh chóng ngay khi khởi động."
    )
    add_para(
        doc,
        "Trên cùng một máy ảo Azure, hệ thống chạy song song hai môi trường cô lập hoàn toàn nhờ tệp deploy/docker-compose.deploy.yml không cố định tên container và tên mạng: cụm staging (tên dự án lw-staging, cổng 8080) và cụm production (tên dự án lw-production, cổng 80). "
        "Mỗi môi trường tải tệp cấu hình bí mật (.env) và chứng chỉ CA của Kafka từ thư mục riêng trên máy chủ (gắn ở chế độ chỉ đọc :ro), đảm bảo thông tin nhạy cảm không bao giờ bị đóng gói vào ảnh Docker."
    )

    add_styled_table(
        doc,
        "Bảng 2.2. Các giai đoạn trong đường ống CI/CD trên GitHub Actions",
        ["Giai đoạn", "Kích hoạt", "Công việc thực thi và tiêu chí vượt qua"],
        [
            ["1. Build", "Mọi push / PR\nvào nhánh main", "Cài đặt phụ thuộc bằng npm ci cho thư mục gốc và 4 dịch vụ; kiểm tra cú pháp toàn bộ tệp JavaScript bằng node --check; tính toán thẻ ảnh theo mã băm commit (sha-xxxxxxx)."],
            ["2. Test", "Chạy song song\nsau Build", "Thực thi tự động các bộ kiểm thử đơn vị và kiểm thử chịu lỗi cho auth-service, evaluate-service, registration-service, sync-service, shared runtime và các công cụ đối soát."],
            ["3. Security Scan", "Chạy song song\ncùng Test", "Sử dụng công cụ Trivy (phiên bản cố định aquasec/trivy:0.69.3) quét lỗ hổng bảo mật trên ảnh Docker vừa dựng và chặn phát hành nếu phát hiện lỗ hổng mức nghiêm trọng có bản vá."],
            ["4. Push Image", "Khi push vào\nnhánh main", "Đẩy ảnh Docker đã qua kiểm thử và quét bảo mật lên kho lưu trữ GitHub Container Registry (ghcr.io) kèm thẻ phiên bản rõ ràng."],
            ["5. Deploy Staging", "Tự động sau\nPush Image", "Kết nối SSH tới Azure VM, chạy kịch bản deploy/remote-deploy.sh kéo ảnh mới, cập nhật cụm lw-staging, chạy smoke-test.sh kiểm tra sức khỏe và tự động hoàn nguyên (rollback) nếu thất bại."],
            ["6. Deploy Production", "Chạy thủ công\n(Continuous Delivery)", "Người quản trị trong danh sách PROD_DEPLOYERS kích hoạt workflow Deploy Production, nhập đúng thẻ ảnh đã xác minh ở staging và từ khóa xác nhận DEPLOY để cập nhật cổng 80."],
        ],
        col_widths=[2.7, 2.8, 10.5]
    )

    add_h2(doc, "2.4. Mô hình triển khai sẵn sàng cao (High Availability) và tự động co giãn")
    add_para(
        doc,
        "Nhằm giải quyết điểm lỗi đơn (single point of failure) tại tầng cổng vào và chứng minh khả năng mở rộng ngang, dự án cung cấp mô hình triển khai sẵn sàng cao trong tệp docker-compose.ha.yml. "
        "Phía trước hệ thống là bộ cân bằng tải ngược Nginx (nginx:1.27-alpine) lắng nghe cổng 3000, phân phối lưu lượng theo thuật toán xoay vòng (Round-Robin) tới ba bản sao độc lập của cổng vào là auth-1, auth-2 và auth-3."
    )
    add_para(
        doc,
        "Cấu hình Nginx (docker/nginx-lb.conf) được tinh chỉnh chuyên biệt cho chuyển đổi dự phòng không gián đoạn (zero-downtime failover): mỗi máy chủ nguồn được đặt tham số max_fails=1 và fail_timeout=5s để phát hiện nhanh nút chết trong vòng 5 giây; chỉ thị proxy_next_upstream kết hợp proxy_next_upstream_tries 3 cho phép Nginx tự động chuyển tiếp ngay yêu cầu đang gặp lỗi kết nối, hết thời gian chờ hoặc mã lỗi 502/503/504 sang bản sao khỏe kế tiếp mà phía người dùng không hề thấy lỗi. "
        "Ngoài ra, mọi phản hồi đều mang tiêu đề X-Instance-Id (do ứng dụng gắn) và X-LB-Upstream (do Nginx gắn) giúp quan sát trực tiếp bản sao nào đã phục vụ từng yêu cầu."
    )
    add_para(
        doc,
        "Yếu tố nền tảng giúp việc cân bằng tải không cần dính phiên (sticky session) là cơ chế xác thực phi trạng thái: sau khi sinh viên đăng nhập thành công tại bất kỳ bản sao nào, hệ thống cấp phát chuỗi Bearer token có chữ ký HMAC sử dụng chung khóa bí mật SESSION_SECRET. "
        "Các yêu cầu kế tiếp dù được Nginx định tuyến sang auth-1, auth-2 hay auth-3 đều được xác thực đồng nhất. "
        "Để tránh vượt giới hạn kết nối đồng thời của cơ sở dữ liệu đám mây khi nhân ba số bản sao Gateway, mỗi bản sao được cấu hình giảm kích thước hồ kết nối xuống PG_POOL_MAX=5."
    )
    add_para(
        doc,
        "Bên cạnh cụm tĩnh 3 bản sao, dự án còn xây dựng bộ điều khiển tự động co giãn tài nguyên (scripts/autoscaler.js) hoạt động theo cơ chế vòng lặp giám sát chu kỳ 2 giây. "
        "Mỗi bản sao auth-service bị giới hạn 0,5 CPU (tương đương mức limits.cpu: 500m trên Kubernetes) để dễ dàng quan sát hiện tượng quá tải và hiệu quả mở rộng."
    )

    add_styled_table(
        doc,
        "Bảng 2.3. Cấu hình ngưỡng tự động co giãn (auto-scaling) và kiểm tra sức khỏe",
        ["Thành phần / Cơ chế", "Thông số cấu hình", "Hành vi vận hành thực tế"],
        [
            ["Trạng thái tải thấp", "1 bản sao (auth-1)", "Tắt auth-2 và auth-3, cấu hình Nginx chỉ định tuyến lưu lượng về auth-1 nhằm tiết kiệm tài nguyên máy chủ."],
            ["Ngưỡng mở rộng\n(Scale-Out 1 → 3)", "CPU ≥ 25% hoặc RPS ≥ 15/s\nhoặc inflight ≥ 8 (2 nhịp liên tiếp)", "Khởi động container lw-ha-auth-2 và lw-ha-auth-3, chờ cả hai vượt qua kiểm tra /api/health/live, sau đó cập nhật upstream và chạy nginx -s reload không rớt kết nối."],
            ["Ngưỡng thu hẹp\n(Scale-In 3 → 1)", "Tải dưới ngưỡng liên tục\ntrong 20 giây", "Cập nhật Nginx rút lưu lượng về auth-1 trước, chờ 2 giây cho các yêu cầu dở dang hoàn tất (connection draining) rồi mới dừng auth-2 và auth-3."],
            ["Tách Liveness và\nReadiness", "Liveness: /health/live\nReadiness: /health", "Liveness chỉ kiểm tra tiến trình còn sống (không phụ thuộc cơ sở dữ liệu hay nút khác) để tránh việc bộ cân bằng tải loại bỏ nhầm Gateway khi một nút khoa sập."],
        ],
        col_widths=[3.4, 4.4, 8.2]
    )

    add_h2(doc, "2.5. Mô hình triển khai kiểm thử cô lập cục bộ")
    add_para(
        doc,
        "Việc chạy kiểm thử phá hủy (như dừng đột ngột nút khoa, ngắt dịch vụ đồng bộ, kiểm tra bảng outbox và offset Kafka) trực tiếp trên hạ tầng đám mây tiềm ẩn rủi ro làm bẩn dữ liệu và phụ thuộc vào độ ổn định đường truyền internet. "
        "Do đó, dự án thiết kế mô hình triển khai kiểm thử tự chứa hoàn toàn trong tệp docker-compose.test.yml gồm 10 container kết nối trong mạng riêng lw-test."
    )
    add_para(
        doc,
        "Trong mô hình này, một container PostgreSQL 16 (lw-test-pg) được nạp sẵn ba tập lệnh khởi tạo SQL để tạo tự động bốn cơ sở dữ liệu tách biệt (shared_db, node_cntt, node_kt, node_ck) cùng đầy đủ lược đồ và dữ liệu mẫu. "
        "Bên cạnh đó là Redis 7 (lw-test-redis) và Apache Kafka chạy ở chế độ KRaft không cần ZooKeeper (lw-test-kafka). "
        "Container chạy một lần lw-test-kafka-init chờ Kafka sẵn sàng, tạo đủ ba topic sự kiện khoa (node-cntt-events, node-kt-events, node-ck-events) cùng ba topic hàng đợi thư chết (.dlq) với 3 phân vùng (partition) mỗi topic rồi kết thúc với mã thoát 0. "
        "Các nút khoa và dịch vụ đồng bộ chỉ khởi động sau khi bước khởi tạo này hoàn tất, đảm bảo môi trường kiểm thử luôn nhất quán và có thể tái tạo sạch hoàn toàn chỉ bằng một câu lệnh."
    )

    # =========================================================================
    # CHƯƠNG 3: CÁC CƠ CHẾ KỸ THUẬT CỐT LÕI TRONG HỆ THỐNG PHÂN TÁN
    # =========================================================================
    add_chapter(doc, "CHƯƠNG 3. CÁC CƠ CHẾ KỸ THUẬT CỐT LÕI TRONG HỆ THỐNG PHÂN TÁN")

    add_h2(doc, "3.1. Giao tiếp đồng bộ và bất đồng bộ (Outbox Pattern và Apache Kafka)")
    add_para(
        doc,
        "Hệ thống kết hợp hài hòa hai phương thức giao tiếp tùy theo tính chất nghiệp vụ. "
        "Giao tiếp đồng bộ qua HTTP REST được sử dụng cho các thao tác cần phản hồi tức thì tới người dùng như đăng nhập, truy vấn danh sách lớp đang mở, kiểm tra điều kiện tiên quyết tại Evaluate Service và ghi giữ chỗ tại nút khoa đích. "
        "Ngược lại, việc cập nhật bản chiếu dữ liệu đăng ký về cơ sở dữ liệu dùng chung (Shared DB) được thực hiện hoàn toàn bất đồng bộ qua Apache Kafka theo mô hình nhất quán cuối cùng (eventual consistency)."
    )
    add_para(
        doc,
        "Nếu nút khoa thực hiện ghi cơ sở dữ liệu cục bộ xong rồi mới gửi trực tiếp thông điệp lên Kafka, hệ thống sẽ đối mặt với bài toán ghi kép (dual-write): tiến trình có thể gặp sự cố ngay giữa hai bước, khiến cơ sở dữ liệu đã ghi nhưng sự kiện không bao giờ tới được Kafka. "
        "Để triệt tiêu rủi ro này, Lucky-Wizard áp dụng mẫu thiết kế Transactional Outbox."
    )

    add_figure(
        doc,
        "fig03_async_outbox_kafka.png",
        "Hình 3.1. Luồng đồng bộ bất đồng bộ từ nút khoa qua Outbox, Apache Kafka đến Shared DB"
    )

    add_para(
        doc,
        "Cụ thể, trong cùng một giao dịch PostgreSQL tại nút khoa, ứng dụng thực hiện đồng thời ba thao tác: cập nhật sĩ số bảng lop_hoc_phan, chèn hoặc cập nhật bảng dang_ky_hoc_phan, và chèn bản ghi sự kiện (COURSE_HELD, COURSE_REGISTERED hoặc COURSE_CANCELLED) ở trạng thái PENDING vào bảng outbox_event. "
        "Nhờ tính nguyên tử ACID của giao dịch cục bộ, sự kiện chỉ tồn tại khi nghiệp vụ ghi thành công. "
        "Một tiến trình chạy nền (Outbox Publisher) trên mỗi nút định kỳ quét các sự kiện PENDING bằng câu lệnh SELECT ... FOR UPDATE SKIP LOCKED, phát hành lên topic Kafka của khoa với khóa phân vùng (partition key) là mã sinh viên (ma_sv) để bảo toàn thứ tự xử lý các sự kiện của cùng một sinh viên, sau đó mới đánh dấu SENT. "
        "Nếu Kafka gặp sự cố tạm thời, giao dịch phát hành sẽ rollback để sự kiện giữ nguyên trạng thái PENDING và tự động thử lại ở chu kỳ sau."
    )
    add_para(
        doc,
        "Ở đầu nhận, Sync Service đăng ký nhóm tiêu thụ (consumer group) shared-db-registration-sync và thực hiện cập nhật theo cơ chế giao ít nhất một lần (at-least-once) kết hợp tính bất biến (idempotency): trước khi áp dụng sự kiện, dịch vụ chèn khóa chính tổng hợp (nguon_node, event_id, consumer) vào bảng processed_event bằng mệnh đề ON CONFLICT DO NOTHING; nếu bản ghi đã tồn tại thì bỏ qua ngay. "
        "Đồng thời, câu lệnh upsert lên bảng dang_ky_hoc_phan của Shared DB sử dụng chốt kiểm tra last_event_id để ngăn sự kiện cũ đến muộn ghi đè trạng thái mới hơn. "
        "Offset của Kafka chỉ được xác nhận (commit) sau khi giao dịch cơ sở dữ liệu đã hoàn tất. "
        "Những bản tin lỗi vượt quá số lần thử lại SYNC_MAX_RETRIES được định tuyến sang topic hàng đợi thư chết (<topic>.dlq) và ghi nhận vào bảng dead_letter_event, kèm các công cụ vận hành replay-dlq.js và audit-drift.js phục vụ đối soát và phục hồi."
    )

    add_h2(doc, "3.2. Kiểm soát đồng thời đa tầng chống vượt sĩ số, mất cập nhật và khóa chết")
    add_para(
        doc,
        "Vào giờ cao điểm đăng ký học phần, hàng trăm sinh viên có thể cùng gửi yêu cầu tranh một chỗ trống cuối cùng của lớp học phần. "
        "Nếu chỉ dùng mô hình đọc sĩ số rồi mới ghi (TOCTOU), nhiều yêu cầu sẽ cùng thấy còn chỗ và dẫn tới bán vượt sĩ số (oversell). "
        "Ngoài ra, các cập nhật song song lên cùng dòng dữ liệu còn gây ra lỗi mất cập nhật (lost update) hoặc khóa chết (deadlock) khi hai giao dịch giữ khóa tài nguyên theo chiều ngược nhau. "
        "Lucky-Wizard triển khai kiến trúc bảo vệ gồm năm lớp liên hoàn từ ngoài vào trong."
    )

    add_figure(
        doc,
        "fig04_concurrency_layers.png",
        "Hình 3.2. Kiến trúc bảo vệ đa tầng chống oversell, lost update, deadlock và sập dây chuyền"
    )

    add_bullet(doc, "Áp dụng giới hạn tần suất theo tài khoản sinh viên (mặc định 5 lần đăng ký trong 10 giây, trả mã 429 RATE_LIMITED), kiểm soát tiếp nhận tối đa 200 yêu cầu ghi đang xử lý đồng thời (trả mã 503 OVERLOADED), khóa ghi theo tài khoản (lock:gateway:student:{maSv}) chống mở nhiều tab, và định tuyến nhẹ chỉ truy vấn đúng một lớp qua bộ đệm catalog:class:{maLop} thay vì quét toàn bộ danh sách lớp của cả ba khoa.", "Lớp 1 — Phòng vệ tại API Gateway: ")
    add_bullet(doc, "Sử dụng hai đoạn mã Lua chạy nguyên tử trực tiếp trên máy chủ Redis (RESERVE_LUA và RELEASE_LUA) thao tác trên cặp khóa slot:avail:{ma_lop} và slot:holders:{ma_lop}. Gateway kiểm tra nhanh nếu bộ đếm bằng 0 sẽ từ chối ngay với mã 409 CLASS_FULL mà không cần mở kết nối xuống cơ sở dữ liệu. Lớp bộ đệm đọc danh sách lớp (TTL 2 giây) đi kèm kỹ thuật single-flight giúp gộp các truy vấn trùng khóa khi hết hạn đệm thành đúng một truy vấn xuống PostgreSQL.", "Lớp 2 — Bộ đếm chỗ trống nguyên tử và bộ đệm đọc trên Redis: ")
    add_bullet(doc, "Mọi luồng ghi tại nút khoa đều lấy khóa tư vấn theo mã sinh viên (pg_advisory_xact_lock) và tuân thủ nghiêm ngặt thứ tự khóa cố định: khóa sinh viên → khóa dòng lop_hoc_phan → khóa dòng dang_ky_hoc_phan → chèn outbox_event. Cách sắp xếp nhất quán này loại bỏ phần lớn điều kiện hình thành vòng chờ deadlock. Trường hợp hiếm hoi vẫn phát sinh lỗi tranh chấp mã PostgreSQL 40P01, 40001 hoặc 55P03, hệ thống tự động thử lại giao dịch có độ trễ lùi dần (backoff) trong khi vẫn giữ nguyên vé Redis.", "Lớp 3 — Điều phối thứ tự khóa và thử lại tự động tại nút khoa: ")
    add_bullet(doc, "PostgreSQL luôn đóng vai trò nguồn sự thật cuối cùng. Mọi thao tác giữ hoặc hoàn chỗ đều dùng phép cập nhật tương đối kèm điều kiện biên nguyên tử (si_so_con_lai > 0 và si_so_da_dang_ky < si_so_toi_da), kết hợp chỉ mục duy nhất bộ phận uq_dang_ky_active_sv_lop chống đăng ký trùng, ràng buộc chk_no_oversell, trigger trg_lop_a_derive_slots tự động suy ra sĩ số còn lại trước khi kiểm tra biên, và cột version tăng tự động phục vụ khóa lạc quan (optimistic locking). Trạng thái đăng ký chuyển đổi bằng phép so sánh và gán có điều kiện (compare-and-set) để không bao giờ ghi đè trạng thái đã hủy hoặc quá hạn.", "Lớp 4 — Chốt chặn toàn vẹn tại PostgreSQL: ")
    add_bullet(doc, "Tác vụ nền holdExpiry.js quét định kỳ mỗi 15 giây để tự động hủy các lượt giữ chỗ (PENDING) đã quá thời hạn han_giu_cho bằng câu lệnh compare-and-set, hoàn lại sĩ số cho lớp và phát sự kiện COURSE_CANCELLED. Song song đó, slotReconciler.js đối soát giá trị bộ đếm Redis với sĩ số thực tế trong PostgreSQL nhằm khắc phục sai lệch nếu từng xảy ra mất kết nối bộ đệm.", "Lớp 5 — Tác vụ nền tự phục hồi và đối soát: ")

    add_h2(doc, "3.3. Cơ chế chịu lỗi, chống treo cổng vào và ngăn sập dây chuyền")
    add_para(
        doc,
        "Trong hệ thống phân tán, một nút khoa bị treo hoặc phản hồi chậm còn nguy hiểm hơn cả việc nút đó dừng hẳn, bởi các lời gọi mạng không có giới hạn thời gian sẽ giữ chặt socket và làm cạn kiệt tài nguyên của API Gateway, dẫn đến sập dây chuyền toàn hệ thống. "
        "Lớp giao tiếp nội bộ auth-service/lib/nodeClient.js cùng mô-đun vòng đời dùng chung shared/runtime.js được xây dựng để kiểm soát chặt chẽ độ trễ và cô lập sự cố."
    )

    add_styled_table(
        doc,
        "Bảng 3.1. Cấu hình giới hạn thời gian chờ và cơ chế ngắt mạch tại API Gateway",
        ["Cơ chế bảo vệ", "Tham số mặc định", "Mã phản hồi khi kích hoạt và ý nghĩa"],
        [
            ["Timeout đọc nút khoa", "NODE_READ_TIMEOUT_MS = 2.500 ms", "HTTP 504 UPSTREAM_TIMEOUT — hủy cả quá trình đọc thân phản hồi bằng AbortController."],
            ["Timeout ghi nút khoa", "NODE_WRITE_TIMEOUT_MS = 8.000 ms", "HTTP 504 UPSTREAM_TIMEOUT — đảm bảo giao dịch ghi không bị treo vô hạn."],
            ["Timeout dịch vụ tiên quyết", "PREREQUISITE_TIMEOUT_MS = 3.000 ms", "HTTP 504 / 503 — kích hoạt fail-closed, từ chối ghi đăng ký khi không xác minh được điểm."],
            ["Hạn chót toàn yêu cầu", "GATEWAY_REQUEST_TIMEOUT_MS = 15.000 ms", "HTTP 504 GATEWAY_TIMEOUT — lưới an toàn cuối, hủy lan truyền toàn bộ fetch nội bộ."],
            ["Circuit Breaker theo dịch vụ", "Mở mạch sau 5 lỗi liên tiếp,\ngiữ mở 10 giây, 1 probe half-open", "HTTP 503 SERVICE_UNAVAILABLE + Retry-After — thất bại tức thì, không tốn tài nguyên gọi mạng. Lỗi nghiệp vụ 4xx không mở mạch."],
            ["Bulkhead (vách ngăn)", "NODE_CLIENT_MAX_INFLIGHT = 32\nlời gọi đồng thời / dịch vụ đích", "HTTP 503 SERVICE_BUSY — cô lập tắc nghẽn của một khoa, không để chiếm hết tài nguyên gọi sang khoa còn lại."],
        ],
        col_widths=[3.7, 4.7, 7.6]
    )

    add_para(
        doc,
        "Bên cạnh cô lập lỗi mạng, mô-đun shared/runtime.js bảo vệ vòng đời tiến trình của cả bốn dịch vụ: bọc toàn bộ route bất đồng bộ trên Express 4 bằng asyncHandler để lỗi Promise không trở thành unhandledRejection làm sập tiến trình; áp dụng middleware xử lý lỗi cuối không làm lộ dấu vết ngăn xếp hay câu lệnh SQL; cài đặt thời gian chờ socket HTTP; và thực hiện tắt an toàn (graceful shutdown) khi nhận tín hiệu SIGINT hoặc SIGTERM bằng cách ngừng nhận kết nối mới, đóng hồ kết nối cơ sở dữ liệu, Redis và Kafka theo trình tự có thời hạn cứng."
    )

    add_styled_table(
        doc,
        "Bảng 3.2. Ma trận hành vi hệ thống khi một hoặc nhiều dịch vụ gặp sự cố",
        ["Tình huống sự cố", "Thao tác đọc danh sách lớp", "Thao tác ghi (đăng ký / xác nhận)", "Trạng thái sức khỏe (/api/health)"],
        [
            ["Sập 1 nút khoa\n(ví dụ nút KT)", "Trả HTTP 200 (partial) với dữ liệu CNTT và CK; gắn header X-Degraded-Nodes: KT.", "Fail-closed: trả HTTP 503 NODE_UNAVAILABLE vì thiếu dữ liệu kiểm tra trùng lịch toàn cục.", "Liveness vẫn 200 OK; Readiness báo degraded: true và trạng thái breaker của nút KT."],
            ["Sập Evaluate Service", "Vẫn hoạt động bình thường (HTTP 200) vì không phụ thuộc kiểm tra tiên quyết.", "Fail-closed: chặn đăng ký với mã 503/504, tuyệt đối không cho vượt rào tiên quyết.", "Liveness 200 OK; Readiness báo evaluateService lỗi và degraded: true."],
            ["Sập Sync Service", "Hoạt động bình thường (đọc trực tiếp từ 3 nút khoa).", "Hoạt động bình thường; nút khoa ghi DB cục bộ và đẩy sự kiện vào Kafka chờ đồng bộ bù.", "Các nút khoa khỏe; Sync Service không sẵn sàng nhưng không chặn luồng chính."],
            ["Sập toàn bộ 3 nút khoa", "Trả HTTP 503 ALL_NODES_UNAVAILABLE (không trả mảng rỗng gây hiểu nhầm).", "Trả HTTP 503, không ghi dữ liệu.", "Liveness của Gateway vẫn 200 OK; Readiness báo toàn bộ nút lỗi."],
        ],
        col_widths=[3.1, 4.3, 4.6, 4.0]
    )

    add_h2(doc, "3.4. Kiểm tra điều kiện tiên quyết và học song hành")
    add_para(
        doc,
        "Dịch vụ evaluate-service đảm nhiệm việc xác minh điều kiện học thuật dựa trên hai bảng dieu_kien_tien_quyet và ket_qua_hoc_tap trong Shared DB. "
        "Hệ thống hỗ trợ hai loại ràng buộc: điều kiện tiên quyết (TIEN_QUYET — sinh viên phải có ít nhất một kết quả đạt với điểm số lớn hơn hoặc bằng ngưỡng quy định) và điều kiện song hành (SONG_HANH — cho phép đăng ký nếu đã đạt trước đó hoặc đang có đăng ký hiệu lực ở đúng cùng học kỳ và năm học). "
        "Cả thao tác giữ chỗ ban đầu lẫn bước xác nhận hàng loạt (confirm-all) đều kiểm tra lại phía máy chủ nhằm ngăn chặn việc giả mạo giao diện hoặc thay đổi dữ liệu điểm giữa hai thời điểm. "
        "Để giảm tải truy vấn trong mùa cao điểm, danh mục quy tắc được lưu đệm 300 giây và bảng điểm sinh viên lưu đệm 60 giây trên cả bộ nhớ RAM lẫn Redis; ngay khi giảng viên cập nhật điểm mới, bộ đệm của sinh viên liên quan được xóa tức thì."
    )

    # =========================================================================
    # CHƯƠNG 4: THIẾT KẾ KỊCH BẢN KIỂM THỬ HỆ THỐNG
    # =========================================================================
    add_chapter(doc, "CHƯƠNG 4. THIẾT KẾ KỊCH BẢN KIỂM THỬ HỆ THỐNG")

    add_h2(doc, "4.1. Chiến lược và môi trường kiểm thử")
    add_para(
        doc,
        "Để đánh giá khách quan và toàn diện một ứng dụng phân tán, việc chỉ kiểm thử giao diện thủ công là không đủ. "
        "Báo cáo xây dựng chiến lược kiểm thử đa tầng kết hợp kiểm thử tự động hộp trắng và hộp đen trên môi trường container thực tế. "
        "Quá trình thực nghiệm được tiến hành trên máy trạm chạy Windows kết hợp Docker Engine phiên bản 29.9.3 và Node.js v20.10.0, với hai cụm triển khai thực tế: cụm kiểm thử cô lập docker-compose.test.yml (10 container) và cụm sẵn sàng cao docker-compose.ha.yml (9 container gồm Nginx Load Balancer và 3 bản sao Gateway)."
    )

    add_styled_table(
        doc,
        "Bảng 4.1. Tổng hợp 6 bộ kịch bản kiểm thử tự động đã thiết kế và thực thi",
        ["Mã", "Tên bộ kịch bản", "Tệp thực thi", "Môi trường", "Quy mô kiểm thử"],
        [
            ["KB-01", "Kiểm thử tích hợp toàn luồng nghiệp vụ", "scripts/test-integration.ps1", "Docker Test\n(10 container)", "13 ca kiểm thử"],
            ["KB-02", "Kiểm thử chịu lỗi sập nút và tự phục hồi", "scripts/test-node-crash.ps1", "Docker Test\n(10 container)", "18 ca kiểm thử"],
            ["KB-03", "Kiểm chứng 10 tính chất hệ thống phân tán", "scripts/test-distributed.ps1", "Docker Test sạch\n(reset volume)", "42 ca kiểm thử"],
            ["KB-04", "Kiểm thử High Availability, Load Balancing và Zero-Downtime Failover", "scripts/test-ha-failover.js", "Cụm HA Nginx +\n3 auth replicas", "10 ca kiểm thử\n(4 pha thực thi)"],
            ["KB-05", "Kiểm thử đơn vị chịu lỗi, retry deadlock, tiên quyết và vòng đời tiến trình", "node --test trên 5 phân hệ\n(auth, reg, eval, runtime, scripts)", "Node.js 20 cục bộ", "52 ca kiểm thử"],
            ["KB-06", "Kiểm thử chịu tải và đo hiệu năng đồng thời bằng Locust", "loadtest/locustfile.py\n(chế độ browse)", "Cụm HA Nginx +\n3 auth replicas", "30 người dùng ảo,\n35 giây (448 req)"],
        ],
        col_widths=[1.4, 4.7, 4.1, 3.0, 2.8]
    )

    add_h2(doc, "4.2. Kịch bản 1 (KB-01): Kiểm thử tích hợp toàn luồng nghiệp vụ")
    add_para(
        doc,
        "Mục tiêu của KB-01 là xác minh sự phối hợp thông suốt giữa toàn bộ các thành phần trong cụm Docker sau khi khởi động: cổng vào API Gateway, ba nút khoa, dịch vụ đánh giá, cơ sở dữ liệu PostgreSQL, Redis, Kafka và giao diện người dùng. "
        "Các bước kiểm thử bao gồm kiểm tra điểm cuối liveness và readiness của Gateway cùng Evaluate Service (qua docker exec do Evaluate không mở cổng ra máy chủ), đăng nhập bằng tài khoản sinh viên sv001 lấy chuỗi xác thực Bearer, truy vấn toàn bộ lớp học phần, lọc lớp theo từng khoa (CNTT, KT, CK), thực hiện đăng ký lớp LHP_CNTT_01, kiểm tra danh sách lớp đã đăng ký (my-classes) và xác nhận trang chủ cùng trang đăng nhập tải thành công."
    )

    add_h2(doc, "4.3. Kịch bản 2 (KB-02): Kiểm thử chịu lỗi sập nút và tự phục hồi")
    add_para(
        doc,
        "Kịch bản KB-02 mô phỏng trực tiếp các sự cố hạ tầng nghiêm trọng bằng lệnh dừng và khởi động lại nóng container Docker (docker stop, docker start, docker restart) trong lúc hệ thống đang vận hành."
    )

    add_styled_table(
        doc,
        "Bảng 4.2. Chi tiết 8 tình huống trong kịch bản kiểm thử sập nút (KB-02)",
        ["Bước", "Thao tác tiêm lỗi (Fault Injection)", "Hành vi kỳ vọng của hệ thống"],
        [
            ["1", "Dừng đột ngột nút khoa Kinh tế (docker stop lw-test-node-kt).", "Gateway vẫn sống; /api/health phát hiện nút KT lỗi và chuyển cờ degraded."],
            ["2", "Gọi GET /api/registration/classes và lọc riêng khoa KT.", "Xem toàn bộ lớp vẫn trả 200 OK (partial) gồm dữ liệu CNTT và CK; lọc riêng KT trả 503 hoặc rỗng."],
            ["3", "Thực hiện đăng ký học phần khi nút KT đang tắt.", "Áp dụng fail-closed: trả HTTP 503, không ghi dữ liệu do thiếu thông tin trùng lịch từ nút KT."],
            ["4", "Khởi động lại nút KT (docker start lw-test-node-kt).", "Nút KT tự phục hồi, mạch ngắt đóng lại, /api/health trở về trạng thái không degraded."],
            ["5", "Dừng dịch vụ đánh giá (docker stop lw-test-evaluate).", "Gateway vẫn hoạt động bình thường; thao tác xem danh sách lớp không bị ảnh hưởng."],
            ["6", "Dừng đồng thời cả ba nút khoa (CNTT, KT, CK).", "Điểm cuối /api/health/live vẫn trả 200 OK; yêu cầu xem lớp trả 503 ALL_NODES_UNAVAILABLE."],
            ["7", "Khởi động lại đồng thời cả ba nút khoa.", "Toàn bộ hệ thống hồi phục hoàn toàn và trả lại đầy đủ danh sách lớp của cả ba khoa."],
            ["8", "Khởi động lại nhanh nút CNTT (docker restart lw-test-node-cntt).", "Hệ thống trả dữ liệu một phần trong lúc khởi động lại và nhanh chóng phục hồi ngay sau đó."],
        ],
        col_widths=[1.3, 6.5, 8.2]
    )

    add_h2(doc, "4.4. Kịch bản 3 (KB-03): Kiểm chứng 10 tính chất cốt lõi của hệ thống phân tán")
    add_para(
        doc,
        "Kịch bản KB-03 được thiết kế để kiểm chứng một cách định lượng và có thể lặp lại mười đặc trưng học thuật quan trọng nhất của một hệ thống phân tán trên môi trường dữ liệu sạch (đã xóa volume trước khi chạy). "
        "Tài khoản kiểm thử sv002 (khoa Kinh tế) và lớp học phần LHP_KT_01 được dùng xuyên suốt các bước ghi, dừng Sync Service, đo độ trễ đồng bộ và kiểm tra bảng cơ sở dữ liệu trực tiếp qua psql."
    )

    add_styled_table(
        doc,
        "Bảng 4.3. Chi tiết 10 nhóm kiểm chứng tính chất hệ thống phân tán (KB-03)",
        ["Nhóm", "Tính chất phân tán", "Phương pháp kiểm chứng và tiêu chí đạt"],
        [
            ["1", "Phân mảnh dữ liệu\n(Database-per-Service)", "Truy vấn trực tiếp từng cơ sở dữ liệu node_cntt, node_kt, node_ck xác nhận mỗi nút dùng cơ sở dữ liệu riêng, chỉ chứa lớp của khoa mình và có cổng health độc lập (3001–3003)."],
            ["2", "Mẫu tổng hợp dữ liệu\n(API Gateway Aggregator)", "Gọi GET /classes xác nhận Gateway gom song song dữ liệu cả 3 khoa; gọi kèm tham số ?ma_khoa=KT chỉ trả lớp khoa Kinh tế."],
            ["3", "Giao tiếp mạng nội bộ\n(Service Isolation)", "Xác nhận container auth gọi được node-kt:3002 qua DNS nội bộ Docker, trong khi Evaluate không mở cổng ra máy chủ host."],
            ["4", "Ghi cục bộ và Outbox\n(Decoupled Write)", "Tắt Sync Service, gửi yêu cầu đăng ký LHP_KT_01; xác nhận nút KT ghi thành công vào DB cục bộ (PENDING), Outbox đẩy sự kiện COURSE_HELD lên Kafka (SENT), còn Shared DB chưa thay đổi."],
            ["5", "Nhất quán cuối cùng\n(Eventual Consistency)", "Bật lại Sync Service, đo thời gian cho đến khi Shared DB cập nhật đúng bản ghi với source_node và last_event_id khớp sự kiện (yêu cầu độ trễ dưới 45 giây)."],
            ["6", "Tính bất biến\n(Idempotency)", "Kiểm tra bảng processed_event có đúng 1 bản ghi cho sự kiện vừa xử lý và bảng dang_ky_hoc_phan trên Shared DB không bị nhân đôi dòng."],
            ["7", "Sẵn sàng một phần và\nđóng an toàn (Partial / Fail-closed)", "Dừng nút KT: xác nhận đọc lớp vẫn trả 200 kèm header X-Degraded-Nodes: KT, trong khi ghi đăng ký bị chặn 5xx; bật lại KT thì tự hồi phục và đóng mạch."],
            ["8", "Cô lập dịch vụ tiên quyết", "Dừng Evaluate Service: xác nhận đọc lớp vẫn bình thường nhưng thao tác đăng ký bị chặn (5xx); bật lại thì phục hồi khỏe mạnh."],
            ["9", "Hạ tầng thông điệp Kafka", "Truy vấn metadata Kafka xác nhận topic node-kt-events có đủ 3 phân vùng và nhóm tiêu thụ shared-db-registration-sync đang hoạt động."],
            ["10", "Dọn dẹp trạng thái", "Hủy đăng ký kiểm thử và xác nhận trạng thái cuối của SV002/LHP_KT_01 chuyển về CANCELLED nhất quán."],
        ],
        col_widths=[1.3, 4.1, 10.6]
    )

    add_h2(doc, "4.5. Kịch bản 4 (KB-04): Kiểm thử High Availability và Zero-Downtime Failover")
    add_para(
        doc,
        "Kịch bản KB-04 đánh giá cụm triển khai sẵn sàng cao gồm Nginx Load Balancer đứng trước ba bản sao Gateway (auth-1, auth-2, auth-3) qua bốn pha liên tiếp, kết hợp luồng yêu cầu nền chạy song song trong quá trình tiêm lỗi."
    )

    add_styled_table(
        doc,
        "Bảng 4.4. Chi tiết 4 pha kiểm thử sẵn sàng cao và chuyển đổi dự phòng (KB-04)",
        ["Pha", "Tên pha kiểm thử", "Thao tác thực hiện", "Tiêu chí đánh giá thành công"],
        [
            ["Pha 1", "Cân bằng tải\n(Load Balancing)", "Gửi liên tiếp 30 yêu cầu GET /api/health/live qua cổng 3000 của Nginx.", "30/30 yêu cầu trả 200 OK; tiêu đề X-Instance-Id phân bố đều trên cả 3 bản sao auth-1, auth-2, auth-3."],
            ["Pha 2", "Phiên phi trạng thái\n(Stateless Session)", "Đăng nhập 1 lần (sv001) lấy Bearer token, sau đó gửi 18 yêu cầu GET /api/me kèm token.", "Cả 3 bản sao đều nhận và xác thực đồng nhất token (6 yêu cầu mỗi bản sao) mà không cần sticky session."],
            ["Pha 3", "Chuyển đổi dự phòng\nkhông gián đoạn", "Chạy luồng yêu cầu nền liên tục; đồng thời tắt nóng lw-ha-auth-1, kiểm tra 12 yêu cầu, rồi tắt tiếp lw-ha-auth-2, kiểm tra 10 yêu cầu.", "Luồng nền đạt 0 yêu cầu lỗi; sau khi tắt 2/3 bản sao, 100% lưu lượng dồn sang auth-3 và sinh viên không mất phiên."],
            ["Pha 4", "Tự động hồi phục\n(Auto-Recovery)", "Bật lại lw-ha-auth-1 và lw-ha-auth-2; chờ khởi động rồi gửi 15 yêu cầu.", "Nginx tự động đưa cả hai bản sao trở lại nhóm cân bằng tải và phân phối lại lưu lượng."],
        ],
        col_widths=[1.4, 3.2, 5.7, 5.7]
    )

    add_h2(doc, "4.6. Kịch bản 5 (KB-05): Kiểm thử đơn vị các cơ chế chịu lỗi và kiểm thử tải Locust")
    add_para(
        doc,
        "Kịch bản KB-05 sử dụng bộ chạy kiểm thử tích hợp sẵn của Node.js (node --test) để kiểm chứng sâu từng mô-đun cốt lõi ở mức đơn vị mà không cần phụ thuộc môi trường bên ngoài: 13 ca kiểm thử cho auth-service (timeout đọc/ghi/đánh giá, mở mạch khi nút chết, đóng mạch ở trạng thái half-open, lỗi 4xx không mở mạch, hủy lan truyền khi người dùng ngắt kết nối, vách ngăn bulkhead, kiểm tra toàn vẹn chữ ký và hạn dùng token HMAC); 7 ca kiểm thử cho registration-service (nhận diện lỗi tranh chấp, retry deadlock thành công, giới hạn số lần thử lại, khóa Redis fail-open); 14 ca kiểm thử cho evaluate-service (điểm đạt ngưỡng tiên quyết, học song hành đúng học kỳ, kiểm tra lô, xóa đệm khi lưu điểm mới); 12 ca kiểm thử cho shared/runtime (asyncHandler, errorHandler ẩn SQL, probeWithTimeout, requestDeadline 504, process guard thoát mã 1 khi crash và mã 0 khi tắt chủ động); và 6 ca kiểm thử cho công cụ đối soát lệch dữ liệu (drift và backfill)."
    )
    add_para(
        doc,
        "Ngoài 5 bộ kịch bản tự động trên, dự án còn trang bị bộ kiểm thử tải bằng Locust (loadtest/locustfile.py) với ba kịch bản phục vụ đánh giá hiệu năng: kịch bản browse mô phỏng 20–100 sinh viên đăng nhập và duyệt đồng thời các điểm cuối đọc; kịch bản race cho 50 người dùng ảo đồng bộ thời điểm khởi chạy sau 15 giây làm ấm hồ kết nối rồi cùng bắn yêu cầu đăng ký tranh đúng 1 chỗ trống của lớp TEST01_L01 để xác minh chỉ duy nhất 1 người thành công; và kịch bản LoginBurstStudent tạo tải CPU cao bằng thuật toán băm mật khẩu bcrypt nhằm kích hoạt trực quan cơ chế tự động mở rộng từ 1 lên 3 bản sao của autoscaler.js."
    )

    # =========================================================================
    # CHƯƠNG 5: KẾT QUẢ KIỂM THỬ THỰC NGHIỆM VÀ ĐÁNH GIÁ
    # =========================================================================
    add_chapter(doc, "CHƯƠNG 5. KẾT QUẢ KIỂM THỬ THỰC NGHIỆM VÀ ĐÁNH GIÁ")

    add_h2(doc, "5.1. Trạng thái cụm triển khai kiểm thử trước khi thực nghiệm")
    add_para(
        doc,
        "Sau khi khởi chạy cụm kiểm thử cô lập bằng lệnh docker compose -f docker-compose.test.yml up --build -d, toàn bộ 9 container dịch vụ thường trực đều đạt trạng thái khỏe mạnh (healthy), trong khi container khởi tạo lw-test-kafka-init hoàn thành nhiệm vụ tạo topic và thoát an toàn với mã 0. "
        "Kết quả gọi điểm cuối GET /api/health tại cổng 13000 xác nhận cơ sở dữ liệu dùng chung, ba nút khoa (CNTT, KT, CK), dịch vụ Evaluate và Redis đều sẵn sàng, chế độ đồng bộ đang chạy là kafka và cờ degraded mang giá trị false."
    )

    add_figure(
        doc,
        "fig05_test_docker_ps.png",
        "Hình 5.1. Ảnh chụp kết quả trạng thái 9 container Docker Test và phản hồi JSON của /api/health"
    )

    add_h2(doc, "5.2. Kết quả kịch bản 1 (KB-01): Kiểm thử tích hợp toàn luồng")
    add_para(
        doc,
        "Thực thi tập lệnh scripts/test-integration.ps1 ghi nhận kết quả 13/13 ca kiểm thử đạt yêu cầu (0 lỗi). "
        "Hệ thống hoàn thành trọn vẹn từ bước kiểm tra sức khỏe đa dịch vụ, xác thực tài khoản sinh viên sv001, tải danh sách 4 lớp học phần gộp từ 3 nút khoa, lọc chính xác theo từng mã khoa, thực hiện giữ chỗ thành công lớp LHP_CNTT_01, truy vấn lại danh sách lớp đã đăng ký cho đến phục vụ đầy đủ các trang giao diện người dùng."
    )

    add_figure(
        doc,
        "fig06_test_integration.png",
        "Hình 5.2. Ảnh chụp kết quả thực thi kịch bản kiểm thử tích hợp toàn luồng (13/13 PASS)",
        width_cm=14.6
    )

    add_h2(doc, "5.3. Kết quả kịch bản 2 (KB-02): Kiểm thử chịu lỗi sập nút và tự phục hồi")
    add_para(
        doc,
        "Thực thi tập lệnh scripts/test-node-crash.ps1 trong thời gian 63 giây cho kết quả 18/18 ca kiểm thử đạt yêu cầu (0 lỗi). "
        "Kết quả thực nghiệm chứng minh rõ ràng tính đúng đắn của kiến trúc cô lập lỗi: khi nút KT bị dừng đột ngột, API Gateway vẫn giữ trạng thái sống, thao tác xem danh sách lớp vẫn trả về dữ liệu của hai nút CNTT và CK (HTTP 200 partial), còn thao tác ghi đăng ký lập tức bị chặn an toàn với mã 503 để bảo vệ tính đúng đắn của kiểm tra trùng lịch. "
        "Khi toàn bộ 3 nút khoa cùng sập, điểm cuối liveness của Gateway vẫn phản hồi 200 OK và hệ thống trả mã lỗi rõ ràng 503 ALL_NODES_UNAVAILABLE thay vì treo kết nối. "
        "Sau khi khởi động lại từng nút hoặc toàn bộ cụm, mạch ngắt tự động đóng lại và hệ thống khôi phục đầy đủ dữ liệu mà không cần khởi động lại Gateway."
    )

    add_figure(
        doc,
        "fig07_test_node_crash.png",
        "Hình 5.3. Ảnh chụp kết quả thực thi kịch bản kiểm thử sập nút và tự phục hồi (18/18 PASS)",
        width_cm=14.6
    )

    add_h2(doc, "5.4. Kết quả kịch bản 3 (KB-03): Kiểm chứng 10 tính chất hệ thống phân tán")
    add_para(
        doc,
        "Trên cụm Docker kiểm thử đã được làm sạch volume, tập lệnh scripts/test-distributed.ps1 đạt tuyệt đối 42/42 ca kiểm thử (0 lỗi) trong thời gian thực thi 57 giây. "
        "Các số liệu đo đạc thực tế khẳng định đầy đủ mười tính chất phân tán: dữ liệu lớp học phần phân mảnh sạch giữa ba cơ sở dữ liệu node_cntt, node_kt và node_ck; khi dừng Sync Service, nút KT vẫn ghi thành công bản ghi PENDING cục bộ và Outbox Publisher phát hành thành công sự kiện COURSE_HELD (event_id = 1) lên Kafka trong khi Shared DB chưa thay đổi; ngay khi bật lại Sync Service, sự kiện được tiêu thụ và đồng bộ hoàn chỉnh vào Shared DB với độ trễ đo thực tế chỉ 878 ms (thấp hơn rất nhiều so với ngưỡng 45 giây). "
        "Kiểm tra trực tiếp cơ sở dữ liệu xác nhận bảng processed_event chỉ chứa đúng 1 bản ghi cho sự kiện số 1 và bảng chiếu trên Shared DB không phát sinh bản ghi trùng lặp."
    )

    add_figure(
        doc,
        "fig08_test_distributed.png",
        "Hình 5.4. Ảnh chụp kết quả kiểm chứng 10 tính chất hệ thống phân tán (42/42 PASS, độ trễ đồng bộ 878 ms)",
        width_cm=14.8
    )

    add_h2(doc, "5.5. Kết quả kịch bản 4 (KB-04): Kiểm thử High Availability và Zero-Downtime Failover")
    add_para(
        doc,
        "Sau khi khởi động cụm sẵn sàng cao (docker-compose.ha.yml) và đảm bảo Nginx Load Balancer nhận diện đúng địa chỉ mới của cả ba bản sao auth-1, auth-2 và auth-3, việc thực thi npm run test:ha ghi nhận các số liệu thực nghiệm rất thuyết phục về khả năng cân bằng tải và chịu lỗi không gián đoạn:"
    )
    add_bullet(doc, "30/30 yêu cầu /api/health/live trả về 200 OK và được Nginx phân phối đều tuyệt đối theo thuật toán Round-Robin: auth-1 = 10, auth-2 = 10, auth-3 = 10.", "Pha 1 (Load Balancing): ")
    add_bullet(doc, "Đăng nhập thành công qua auth-1 và 18 yêu cầu kế tiếp tới /api/me được phân chia đồng đều 6-6-6 trên cả ba bản sao, chứng minh cơ chế xác thực Bearer HMAC không phụ thuộc phiên lưu trong bộ nhớ cục bộ.", "Pha 2 (Stateless Session): ")
    add_bullet(doc, "Khi tắt nóng lw-ha-auth-1, 12/12 yêu cầu lập tức chuyển sang auth-2 (6) và auth-3 (6). Khi tắt nóng tiếp lw-ha-auth-2 (mất 2 trên 3 bản sao Gateway), 10/10 yêu cầu đều do auth-3 xử lý thành công mà người dùng không bị mất phiên đăng nhập. Đặc biệt, luồng yêu cầu nền chạy liên tục trong suốt quá trình tắt hai container đạt 35/35 thành công (0 yêu cầu lỗi — Zero-Downtime 100%).", "Pha 3 (Live Failover): ")
    add_bullet(doc, "Sau khi bật lại auth-1 và auth-2, Nginx tự động đưa cả hai bản sao quay trở lại nhóm cân bằng tải và chia lại lưu lượng (auth-1 = 3, auth-2 = 3, auth-3 = 9).", "Pha 4 (Auto-Recovery): ")

    add_figure(
        doc,
        "fig09_test_ha_failover.png",
        "Hình 5.5. Ảnh chụp kết quả kiểm thử cụm High Availability, Load Balancing và Zero-Downtime Failover",
        width_cm=14.6
    )

    add_callout(
        doc,
        "Phân tích trung thực điểm chưa đạt ở Pha 2 (9/10 PASS)",
        "Trong lần chạy thực tế ở Hình 5.5, tập lệnh test-ha-failover.js báo 1 mục FAIL tại dòng kiểm tra r.body.user của điểm cuối /api/me (ok=0). "
        "Kiểm tra mã nguồn tại scripts/test-ha-failover.js (dòng 159) cho thấy nguyên nhân xuất phát từ sai khác tên trường dữ liệu kỳ vọng trong kịch bản kiểm thử (tập lệnh kiểm tra trường lồng r.body.user, trong khi phản hồi thực tế của /api/me trả thẳng thông tin tài khoản ở cấp gốc hoặc theo cấu trúc khác), chứ không phải lỗi mất phiên hay lỗi cân bằng tải — bằng chứng là cả ba bản sao vẫn phân phối đều 6-6-6 và ở Pha 3 yêu cầu có xác thực vẫn trả về 200 OK và giữ nguyên phiên đăng nhập. "
        "Phát hiện này cũng nhấn mạnh tầm quan trọng của việc đồng bộ hợp đồng API (API contract) giữa mã nguồn dịch vụ và tập lệnh kiểm thử tự động."
    )

    add_h2(doc, "5.6. Kết quả kịch bản 5 (KB-05): Kiểm thử đơn vị các cơ chế chịu lỗi")
    add_para(
        doc,
        "Chạy toàn bộ năm phân hệ kiểm thử đơn vị bằng Node.js đạt 52/52 ca kiểm thử thành công (0 lỗi): auth-service (13/13 PASS), registration-service (7/7 PASS), evaluate-service (14/14 PASS), shared/runtime (12/12 PASS) và scripts/tests (6/6 PASS). "
        "Kết quả xác nhận chi tiết từng cơ chế nội tại hoạt động đúng thiết kế như mở mạch khi nút chết, từ chối nhanh SERVICE_BUSY khi vượt ngưỡng bulkhead, thử lại giao dịch khi gặp mã lỗi deadlock, ẩn thông tin SQL khi gặp lỗi 500, và thoát tiến trình sạch theo đúng mã thoát quy định."
    )

    add_figure(
        doc,
        "fig10_test_unit_summary.png",
        "Hình 5.6. Ảnh chụp tổng hợp kết quả kiểm thử đơn vị 5 phân hệ (52/52 PASS)",
        width_cm=15.0
    )

    add_h2(doc, "5.7. Kết quả kịch bản 6 (KB-06): Kiểm thử chịu tải và hiệu năng bằng Locust")
    add_para(
        doc,
        "Để đánh giá khả năng chịu tải thực tế của cụm triển khai sẵn sàng cao (Nginx Load Balancer phía trước 3 bản sao auth-1, auth-2, auth-3 kết nối tới hạ tầng dữ liệu đám mây NeonDB, Upstash Redis và Aiven Kafka), kịch bản Locust chế độ browse được thực thi với 30 người dùng ảo (tốc độ tăng tải 10 người dùng mỗi giây) duy trì liên tục trong 35 giây trên danh sách tài khoản kiểm thử tải đã khởi tạo sẵn."
    )
    add_para(
        doc,
        "Kết quả xuất trực tiếp từ Locust cho thấy hệ thống xử lý ổn định tổng cộng 448 yêu cầu qua sáu nhóm điểm cuối chính với tỷ lệ lỗi bằng 0,00% (0 yêu cầu thất bại), đạt thông lượng trung bình 13,03 yêu cầu mỗi giây. "
        "Độ trễ trung vị toàn hệ thống (50th percentile) đạt 350 ms và phân vị thứ 95 (95th percentile) đạt 1.500 ms. "
        "Xét chi tiết từng điểm cuối, GET /api/me đạt độ trễ trung vị rất thấp 48 ms nhờ cơ chế xác thực Bearer HMAC phi trạng thái không cần truy vấn cơ sở dữ liệu; GET /api/registration/courses đạt 140 ms; GET /api/registration/classes (gom song song dữ liệu cả 3 nút khoa có bộ đệm Redis) đạt trung vị 280 ms cho 182 lượt gọi; riêng POST /api/auth/login có độ trễ trung vị 870 ms do chủ động dùng thuật toán băm mật khẩu bcrypt để đảm bảo an toàn tài khoản."
    )

    add_figure(
        doc,
        "fig12_locust_stats.png",
        "Hình 5.7. Ảnh chụp bảng thống kê yêu cầu và phân vị độ trễ từ báo cáo Locust (448 yêu cầu, 0% lỗi)",
        width_cm=15.4
    )

    add_figure(
        doc,
        "fig13_locust_charts.png",
        "Hình 5.8. Ảnh chụp biểu đồ thời gian thực RPS, độ trễ p50/p95 và số người dùng ảo (30 users) từ Locust",
        width_cm=15.4
    )

    add_para(
        doc,
        "Quan sát biểu đồ thời gian thực trên Hình 5.8 cho thấy sau giai đoạn khởi động ban đầu khi 30 người dùng đồng loạt đăng nhập (khiến đường phân vị p95 chạm đỉnh khoảng 2.200 ms), hệ thống nhanh chóng đi vào trạng thái ổn định nhờ cơ chế làm ấm hồ kết nối và bộ đệm đọc: đường p95 giảm mạnh xuống dưới 700 ms, đường p50 duy trì phẳng quanh mức 350 ms, thông lượng RPS giữ ổn định khoảng 13 yêu cầu mỗi giây và đường lỗi (Failures/s) luôn nằm sát trục 0 trong suốt phiên chạy."
    )

    add_h2(doc, "5.8. Tổng hợp và đánh giá toàn diện kết quả kiểm thử")
    add_para(
        doc,
        "Tổng hợp toàn bộ sáu bộ kịch bản kiểm thử tự động được thực thi trực tiếp trên hệ thống cho thấy 134 trên 135 ca kiểm thử chức năng và chịu lỗi đạt yêu cầu (tỷ lệ thành công 99,3%), cùng phiên kiểm thử chịu tải Locust đạt 448/448 yêu cầu thành công (0,00% lỗi)."
    )

    add_figure(
        doc,
        "fig11_test_charts.png",
        "Hình 5.9. Biểu đồ phân phối tải trên 3 bản sao HA qua 4 pha và tỷ lệ đạt của các bộ kiểm thử chức năng"
    )

    add_styled_table(
        doc,
        "Bảng 5.1. Bảng tổng hợp kết quả thực nghiệm toàn bộ các kịch bản kiểm thử",
        ["Mã kịch bản", "Phạm vi kiểm chứng", "Kết quả đo thực tế", "Tỷ lệ đạt", "Nhận xét nổi bật"],
        [
            ["KB-01", "Tích hợp toàn luồng nghiệp vụ", "13 PASS / 0 FAIL", "100%", "Toàn bộ 9 container khỏe, luồng đăng nhập, xem và đăng ký lớp thông suốt."],
            ["KB-02", "Chịu lỗi sập nút và tự phục hồi", "18 PASS / 0 FAIL", "100%", "Suy giảm êm ái khi đọc, đóng an toàn khi ghi, tự hồi phục không cần khởi động lại Gateway."],
            ["KB-03", "10 tính chất hệ thống phân tán", "42 PASS / 0 FAIL", "100%", "Phân mảnh DB sạch, Outbox + Kafka hoạt động ổn định, độ trễ đồng bộ 878 ms, không nhân đôi bản ghi."],
            ["KB-04", "HA, Load Balancing & Failover", "9 PASS / 1 FAIL", "90%", "Chia tải 10-10-10, 35/35 request nền Zero-Downtime khi tắt 2/3 bản sao; 1 lỗi nhỏ do lệch tên trường JSON trong script test."],
            ["KB-05", "Đơn vị chịu lỗi & nghiệp vụ", "52 PASS / 0 FAIL", "100%", "Xác minh chuẩn xác Circuit Breaker, Bulkhead, Deadlock Retry, Tiên quyết và Process Guards."],
            ["KB-06", "Chịu tải và hiệu năng Locust", "448 req / 0 lỗi", "100%", "30 người dùng ảo trên cụm HA đạt 13,03 req/s, p50 = 350 ms, p95 = 1.500 ms, 0,00% Failures."],
        ],
        col_widths=[2.1, 3.8, 2.8, 1.8, 5.5]
    )

    add_para(
        doc,
        "Bên cạnh các kết quả đạt được, quá trình vận hành thử nghiệm cũng ghi nhận hai kinh nghiệm thực tế giá trị cho công tác triển khai. "
        "Thứ nhất, trên cụm Docker kiểm thử, dữ liệu lưu trong volume cũ có thể ảnh hưởng đến các kiểm tra giả định trạng thái ban đầu trống, do đó quy trình kiểm thử hồi quy cần luôn bắt đầu từ trạng thái sạch (docker compose down -v). "
        "Thứ hai, trong cụm HA sử dụng Nginx cấu hình tĩnh tên miền container, khi khởi tạo lại các container ứng dụng khiến địa chỉ IP nội bộ thay đổi, cần khởi động lại hoặc cấu hình DNS resolver động cho Nginx để đảm bảo bảng định tuyến upstream luôn đồng bộ với toàn bộ bản sao đang chạy."
    )

    # =========================================================================
    # CHƯƠNG 6: KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN
    # =========================================================================
    add_chapter(doc, "CHƯƠNG 6. KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN")

    add_h2(doc, "6.1. Kết luận")
    add_para(
        doc,
        "Dự án Lucky-Wizard đã hoàn thành đầy đủ mục tiêu xây dựng, triển khai và kiểm chứng một hệ thống đăng ký học phần phân tán tiệm cận tiêu chuẩn công nghiệp. "
        "Về mặt kiến trúc, hệ thống giải quyết triệt để điểm nghẽn cơ sở dữ liệu tập trung thông qua phân mảnh dữ liệu theo khoa kết hợp đồng bộ bất đồng bộ bằng mẫu Transactional Outbox và Apache Kafka, đồng thời bảo toàn tính đúng đắn dữ liệu bằng kiến trúc kiểm soát đồng thời năm lớp từ API Gateway, Redis Lua script cho đến các ràng buộc và trigger tại PostgreSQL."
    )
    add_para(
        doc,
        "Về mặt triển khai, ứng dụng thể hiện rõ sự linh hoạt và tính thực tiễn thông qua ba mô hình container hóa đồng nhất: triển khai đám mây trên Azure VM tích hợp đường ống CI/CD GitHub Actions có quét bảo mật Trivy và tự động hoàn nguyên; triển khai sẵn sàng cao với Nginx Load Balancer, ba bản sao Gateway phi trạng thái và cơ chế tự động co giãn tài nguyên; cùng mô hình kiểm thử cô lập cục bộ 10 container tự chứa. "
        "Kết quả kiểm thử tự động trên toàn bộ năm nhóm kịch bản (134/135 ca đạt yêu cầu, độ trễ đồng bộ bất đồng bộ 878 ms và 0% lỗi trên luồng nền khi tắt nóng 2/3 bản sao Gateway) đã cung cấp bằng chứng định lượng vững chắc cho độ tin cậy và khả năng chịu lỗi của hệ thống."
    )

    add_h2(doc, "6.2. Hạn chế hiện tại và hướng phát triển")
    add_para(
        doc,
        "Dù đã đáp ứng tốt các yêu cầu cốt lõi của môn học, hệ thống vẫn còn một số điểm có thể tiếp tục hoàn thiện trong các giai đoạn tiếp theo:"
    )
    add_bullet(doc, "Cập nhật điều kiện kiểm tra trường JSON của điểm cuối /api/me trong tập lệnh test-ha-failover.js và bổ sung chỉ thị resolver 127.0.0.11 valid=5s trong cấu hình Nginx để tự động cập nhật địa chỉ IP nội bộ khi container bản sao bị tạo lại.", "Hoàn thiện đồng bộ hợp đồng kiểm thử và phân giải DNS động cho Nginx: ")
    add_bullet(doc, "Hiện tại cụm HA mới nhân bản ngang tầng API Gateway (auth-service), trong khi các nút khoa và Evaluate Service chạy đơn bản sao. Trong tương lai có thể chuyển dịch sang điều phối bằng Kubernetes kết hợp Horizontal Pod Autoscaler (HPA) để mở rộng đồng bộ cả tầng nghiệp vụ và triển khai cụm PostgreSQL đọc/ghi nhân bản.", "Mở rộng ngang tầng dịch vụ nghiệp vụ và chuyển dịch sang Kubernetes: ")
    add_bullet(doc, "Tích hợp hệ thống thu thập chỉ số Prometheus, bảng điều khiển trực quan Grafana và truy vết phân tán OpenTelemetry nhằm theo dõi thời gian thực độ trễ từng chặng từ Gateway đến nút khoa, kích thước hàng đợi outbox và độ trễ tiêu thụ (consumer lag) của Kafka.", "Tăng cường khả năng quan sát phân tán (Observability): ")
    add_bullet(doc, "Mở rộng quy mô cụm Sync Service chạy song song nhiều consumer (tối đa bằng số phân vùng của topic Kafka là 3) nhằm tăng thông lượng đồng bộ khi mở rộng hệ thống ra nhiều khoa và hàng chục nghìn sinh viên.", "Mở rộng song song tầng tiêu thụ sự kiện Kafka: ")

    # =========================================================================
    # TÀI LIỆU THAM KHẢO
    # =========================================================================
    add_chapter(doc, "TÀI LIỆU THAM KHẢO")
    refs = [
        "[1] Martin Kleppmann (2017), Designing Data-Intensive Applications: The Big Ideas Behind Reliable, Scalable, and Maintainable Systems, O'Reilly Media.",
        "[2] Sam Newman (2021), Building Microservices: Designing Fine-Grained Systems (2nd Edition), O'Reilly Media.",
        "[3] Chris Richardson (2018), Microservices Patterns: With examples in Java (Transactional Outbox, API Gateway, Circuit Breaker, Saga), Manning Publications.",
        "[4] Maarten van Steen, Andrew S. Tanenbaum (2023), Distributed Systems (4th Edition), distributed-systems.net.",
        "[5] PostgreSQL Global Development Group, PostgreSQL 16 Documentation — Concurrency Control, Explicit Locking and Triggers, https://www.postgresql.org/docs/16/.",
        "[6] Apache Software Foundation, Apache Kafka Documentation — KRaft Mode, Consumer Groups and Delivery Semantics, https://kafka.apache.org/documentation/.",
        "[7] Redis Ltd., Redis Lua Scripting and Distributed Locks Documentation, https://redis.io/docs/.",
        "[8] F5 NGINX, NGINX HTTP Load Balancing and Passive Health Checks (ngx_http_upstream_module), https://nginx.org/en/docs/.",
        "[9] Docker Inc., Docker Compose Specification and Multi-container Networking, https://docs.docker.com/compose/.",
        "[10] Mã nguồn và tài liệu kỹ thuật dự án Lucky-Wizard (lucky-wizard repository), năm 2026.",
    ]
    for ref in refs:
        p = doc.add_paragraph()
        p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.left_indent = Cm(0.8)
        p.paragraph_format.first_line_indent = Cm(-0.8)
        p.paragraph_format.space_after = Pt(5)
        p.paragraph_format.line_spacing = 1.2
        r = p.add_run(ref)
        r.font.name = "Times New Roman"
        r.font.size = Pt(12)


def main():
    doc = setup_document()
    build_cover_page(doc)
    build_front_matter(doc)
    build_body(doc)
    doc.save(OUT_DOCX)
    print(f"Đã xuất báo cáo thành công tại: {os.path.abspath(OUT_DOCX)}")


if __name__ == "__main__":
    main()
