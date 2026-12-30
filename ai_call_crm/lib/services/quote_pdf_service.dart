import 'dart:io';
import 'package:intl/intl.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:share_plus/share_plus.dart';
import '../models/crm_models.dart';

class QuotePdfService {
  static Future<File> generateAndShareQuote({
    required LeadModel lead,
    required Map<String, dynamic> branding,
  }) async {
    final pdf = pw.Document();
    const companyName = 'FireVy Co.';
    final email = branding['email']?.toString() ?? '';
    final phone = branding['phone']?.toString() ?? '';
    final address = branding['address']?.toString() ?? '';
    final gst = branding['gst']?.toString() ?? '';
    final terms = branding['terms']?.toString() ??
        'Quotation valid for 15 days. 50% advance to confirm order.';

    final now = DateTime.now();
    final today = DateFormat('d MMM yyyy').format(now);
    final quoteDateCode = DateFormat('yyyyMMdd').format(now);
    final quoteId = 'QT-${lead.leadCode}-$quoteDateCode';

    // Use ASCII "Rs. " so the default PDF font never renders a broken Rupee glyph
    final valueFmt = NumberFormat.currency(
      locale: 'en_IN',
      symbol: 'Rs. ',
      decimalDigits: 0,
    ).format(lead.dealValue);

    final hasPrevBudget = lead.previousDealValue != null &&
        lead.previousDealValue! > 0 &&
        lead.previousDealValue != lead.dealValue;
    final prevValueFmt = hasPrevBudget
        ? NumberFormat.currency(
            locale: 'en_IN',
            symbol: 'Rs. ',
            decimalDigits: 0,
          ).format(lead.previousDealValue)
        : null;

    final projectTitle = lead.currentProjectTitle?.trim().isNotEmpty == true
        ? lead.currentProjectTitle!.trim()
        : 'Proposed Project';

    final items = lead.requirements.isNotEmpty
        ? lead.requirements
        : [
            lead.lastSummary?.split('\n').firstOrNull?.trim().isNotEmpty == true
                ? lead.lastSummary!.split('\n').first.trim()
                : 'Project implementation & deliverables'
          ];

    pdf.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.all(36),
        build: (context) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Container(
              width: double.infinity,
              padding: const pw.EdgeInsets.all(22),
              decoration: pw.BoxDecoration(
                color: PdfColor.fromHex('#2563EB'),
                borderRadius: pw.BorderRadius.circular(10),
              ),
              child: pw.Row(
                mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                crossAxisAlignment: pw.CrossAxisAlignment.start,
                children: [
                  pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.start,
                    children: [
                      pw.Text(
                        companyName,
                        style: pw.TextStyle(
                          color: PdfColors.white,
                          fontSize: 24,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                      if (address.isNotEmpty)
                        pw.Text(
                          address,
                          style: const pw.TextStyle(color: PdfColors.white, fontSize: 10),
                        ),
                      if (phone.isNotEmpty || email.isNotEmpty)
                        pw.Text(
                          [phone, email].where((e) => e.isNotEmpty).join(' | '),
                          style: const pw.TextStyle(color: PdfColors.white, fontSize: 10),
                        ),
                      if (gst.isNotEmpty)
                        pw.Text(
                          'GSTIN: $gst',
                          style: const pw.TextStyle(color: PdfColors.white, fontSize: 10),
                        ),
                    ],
                  ),
                  pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.end,
                    children: [
                      pw.Text(
                        'PROJECT QUOTATION',
                        style: pw.TextStyle(
                          color: PdfColors.white,
                          fontSize: 14,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                      pw.SizedBox(height: 4),
                      pw.Text(
                        quoteId,
                        style: const pw.TextStyle(color: PdfColors.white, fontSize: 10),
                      ),
                      pw.Text(
                        'Date: $today',
                        style: const pw.TextStyle(color: PdfColors.white, fontSize: 10),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            pw.SizedBox(height: 22),
            pw.Row(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [
                pw.Expanded(
                  child: pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.start,
                    children: [
                      pw.Text(
                        'PREPARED FOR',
                        style: pw.TextStyle(
                          color: PdfColors.grey600,
                          fontSize: 9,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                      pw.SizedBox(height: 4),
                      pw.Text(
                        lead.name,
                        style: pw.TextStyle(fontSize: 15, fontWeight: pw.FontWeight.bold),
                      ),
                      pw.Text(lead.phone, style: const pw.TextStyle(fontSize: 11)),
                    ],
                  ),
                ),
                pw.Expanded(
                  child: pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.end,
                    children: [
                      pw.Text(
                        'PROJECT',
                        style: pw.TextStyle(
                          color: PdfColors.grey600,
                          fontSize: 9,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                      pw.SizedBox(height: 4),
                      pw.Text(
                        projectTitle,
                        textAlign: pw.TextAlign.right,
                        style: pw.TextStyle(fontSize: 13, fontWeight: pw.FontWeight.bold),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            pw.SizedBox(height: 20),
            pw.Text(
              'SCOPE & REQUIREMENTS',
              style: pw.TextStyle(
                color: PdfColors.grey600,
                fontSize: 9,
                fontWeight: pw.FontWeight.bold,
              ),
            ),
            pw.SizedBox(height: 8),
            pw.Table(
              border: pw.TableBorder.all(color: PdfColors.grey300),
              children: [
                pw.TableRow(
                  decoration: const pw.BoxDecoration(color: PdfColors.grey200),
                  children: [
                    pw.Padding(
                      padding: const pw.EdgeInsets.all(8),
                      child: pw.Text('#', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                    ),
                    pw.Padding(
                      padding: const pw.EdgeInsets.all(8),
                      child: pw.Text('Requirement / Deliverable',
                          style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                    ),
                  ],
                ),
                ...items.asMap().entries.map(
                      (e) => pw.TableRow(
                        children: [
                          pw.Padding(
                            padding: const pw.EdgeInsets.all(8),
                            child: pw.Text('${e.key + 1}'),
                          ),
                          pw.Padding(
                            padding: const pw.EdgeInsets.all(8),
                            child: pw.Text(e.value),
                          ),
                        ],
                      ),
                    ),
              ],
            ),
            if (lead.lastSummary != null && lead.lastSummary!.trim().isNotEmpty) ...[
              pw.SizedBox(height: 16),
              pw.Text(
                'PROJECT SUMMARY',
                style: pw.TextStyle(
                  color: PdfColors.grey600,
                  fontSize: 9,
                  fontWeight: pw.FontWeight.bold,
                ),
              ),
              pw.SizedBox(height: 4),
              pw.Text(
                lead.lastSummary!.trim(),
                style: const pw.TextStyle(fontSize: 10.5, color: PdfColors.grey800),
              ),
            ],
            pw.SizedBox(height: 22),
            pw.Container(
              width: double.infinity,
              padding: const pw.EdgeInsets.all(14),
              decoration: pw.BoxDecoration(
                color: PdfColor.fromHex('#ECFDF5'),
                borderRadius: pw.BorderRadius.circular(8),
                border: pw.Border.all(color: PdfColor.fromHex('#6EE7B7')),
              ),
              child: pw.Row(
                mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                children: [
                  pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.start,
                    children: [
                      pw.Text(
                        'ESTIMATED BUDGET',
                        style: pw.TextStyle(
                          fontSize: 12,
                          fontWeight: pw.FontWeight.bold,
                          color: PdfColor.fromHex('#065F46'),
                        ),
                      ),
                      if (prevValueFmt != null)
                        pw.Text(
                          'Revised from $prevValueFmt',
                          style: pw.TextStyle(
                            fontSize: 9.5,
                            color: PdfColor.fromHex('#047857'),
                          ),
                        ),
                    ],
                  ),
                  pw.Text(
                    valueFmt,
                    style: pw.TextStyle(
                      fontSize: 18,
                      fontWeight: pw.FontWeight.bold,
                      color: PdfColor.fromHex('#047857'),
                    ),
                  ),
                ],
              ),
            ),
            pw.Spacer(),
            pw.Divider(color: PdfColors.grey300),
            pw.Text(
              'Terms & Conditions',
              style: pw.TextStyle(
                fontSize: 10,
                fontWeight: pw.FontWeight.bold,
                color: PdfColors.grey700,
              ),
            ),
            pw.SizedBox(height: 4),
            pw.Text(
              terms,
              style: const pw.TextStyle(fontSize: 9.5, color: PdfColors.grey700),
            ),
            pw.SizedBox(height: 10),
            pw.Text(
              'Thank you for considering $companyName.',
              style: pw.TextStyle(
                fontSize: 10,
                fontWeight: pw.FontWeight.bold,
                color: PdfColor.fromHex('#2563EB'),
              ),
            ),
          ],
        ),
      ),
    );

    final dir = await getTemporaryDirectory();
    final safeCode = lead.leadCode.replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '');
    final file = File('${dir.path}/quotation_$safeCode.pdf');
    await file.writeAsBytes(await pdf.save());

    final greeting = lead.name.trim().isNotEmpty && lead.name != 'Unknown Caller'
        ? 'Hello ${lead.name.trim()},'
        : 'Hello,';
    await SharePlus.instance.share(
      ShareParams(
        files: [XFile(file.path)],
        text:
            '$greeting please find attached our quotation ($quoteId) for $projectTitle — Estimated Budget: $valueFmt. Thank you for considering $companyName.',
      ),
    );
    return file;
  }
}
