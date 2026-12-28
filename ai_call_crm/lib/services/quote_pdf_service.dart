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
    final companyName = branding['company_name']?.toString() ?? 'FireVy Solutions';
    final email = branding['email']?.toString() ?? '';
    final phone = branding['phone']?.toString() ?? '';
    final address = branding['address']?.toString() ?? '';
    final gst = branding['gst']?.toString() ?? '';
    final terms = branding['terms']?.toString() ??
        'Quotation valid for 15 days. 50% advance to confirm order.';

    final today = DateFormat('d MMM yyyy').format(DateTime.now());
    final valueFmt = NumberFormat.currency(
      locale: 'en_IN',
      symbol: 'INR ',
      decimalDigits: 0,
    ).format(lead.dealValue);

    final items = lead.requirements.isNotEmpty
        ? lead.requirements
        : [
            lead.lastSummary?.split('\n').firstOrNull ??
                'Proposed CRM / Solution Implementation'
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
              padding: const pw.EdgeInsets.all(20),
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
                          fontSize: 22,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                      if (address.isNotEmpty)
                        pw.Text(
                          address,
                          style: const pw.TextStyle(
                            color: PdfColors.white,
                            fontSize: 10,
                          ),
                        ),
                      if (phone.isNotEmpty || email.isNotEmpty)
                        pw.Text(
                          [phone, email].where((e) => e.isNotEmpty).join(' | '),
                          style: const pw.TextStyle(
                            color: PdfColors.white,
                            fontSize: 10,
                          ),
                        ),
                      if (gst.isNotEmpty)
                        pw.Text(
                          'GSTIN: $gst',
                          style: const pw.TextStyle(
                            color: PdfColors.white,
                            fontSize: 10,
                          ),
                        ),
                    ],
                  ),
                  pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.end,
                    children: [
                      pw.Text(
                        'QUOTATION',
                        style: pw.TextStyle(
                          color: PdfColors.white,
                          fontSize: 16,
                          fontWeight: pw.FontWeight.bold,
                        ),
                      ),
                      pw.SizedBox(height: 4),
                      pw.Text(
                        'Ref: ${lead.leadCode}',
                        style: const pw.TextStyle(
                          color: PdfColors.white,
                          fontSize: 10,
                        ),
                      ),
                      pw.Text(
                        'Date: $today',
                        style: const pw.TextStyle(
                          color: PdfColors.white,
                          fontSize: 10,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            pw.SizedBox(height: 24),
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
              style: pw.TextStyle(fontSize: 16, fontWeight: pw.FontWeight.bold),
            ),
            pw.Text(lead.phone, style: const pw.TextStyle(fontSize: 11)),
            pw.SizedBox(height: 20),
            pw.Text(
              'SCOPE & DELIVERABLES',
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
                      child: pw.Text('#',
                          style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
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
            pw.SizedBox(height: 20),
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
                  pw.Text(
                    'TOTAL ESTIMATED VALUE',
                    style: pw.TextStyle(
                      fontSize: 12,
                      fontWeight: pw.FontWeight.bold,
                      color: PdfColor.fromHex('#065F46'),
                    ),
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
            if (lead.lastPromise != null && lead.lastPromise!.isNotEmpty) ...[
              pw.SizedBox(height: 16),
              pw.Text(
                'Notes / Commitment: ${lead.lastPromise}',
                style: const pw.TextStyle(fontSize: 10.5),
              ),
            ],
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
          ],
        ),
      ),
    );

    final dir = await getTemporaryDirectory();
    final file = File('${dir.path}/Quote_${lead.leadCode}.pdf');
    await file.writeAsBytes(await pdf.save());

    await SharePlus.instance.share(
      ShareParams(
        files: [XFile(file.path)],
        text:
            'Hi ${lead.name}, please find attached our quotation (${lead.leadCode}) for $valueFmt from $companyName.',
      ),
    );
    return file;
  }
}
