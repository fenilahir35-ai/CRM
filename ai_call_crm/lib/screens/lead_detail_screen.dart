import 'dart:async';
import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:just_audio/just_audio.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/crm_models.dart';
import '../services/api_service.dart';
import '../services/quote_pdf_service.dart';
import '../theme/app_theme.dart';

class LeadDetailScreen extends StatefulWidget {
  final String leadId;
  final bool openMeetingOnLoad;
  final String? autoExpandCallId;
  const LeadDetailScreen({
    super.key,
    required this.leadId,
    this.openMeetingOnLoad = false,
    this.autoExpandCallId,
  });

  @override
  State<LeadDetailScreen> createState() => _LeadDetailScreenState();
}

class _LeadDetailScreenState extends State<LeadDetailScreen> {
  LeadModel? _lead;
  List<CallLogModel> _calls = [];
  List<MeetingModel> _meetings = [];
  String? _collisionWarning;
  bool _loading = true;
  String? _error;

  final _player = AudioPlayer();
  StreamSubscription<PlayerState>? _playerSub;
  String? _playingCallId;
  bool _isPlaying = false;
  final Set<String> _expandedTranscripts = {};
  bool _retryingAudio = false;

  @override
  void initState() {
    super.initState();
    if (widget.autoExpandCallId != null && widget.autoExpandCallId!.isNotEmpty) {
      _expandedTranscripts.add(widget.autoExpandCallId!);
    }
    _playerSub = _player.playerStateStream.listen((state) {
      if (!mounted) return;
      setState(() {
        _isPlaying = state.playing &&
            state.processingState != ProcessingState.completed;
        if (state.processingState == ProcessingState.completed) {
          _playingCallId = null;
        }
      });
    });
    _load().then((_) {
      if (widget.openMeetingOnLoad && mounted && _lead != null) {
        _showMeetingDialog();
      }
    });
  }

  @override
  void dispose() {
    _playerSub?.cancel();
    _player.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await ApiService.instance.getLeadDetail(widget.leadId);
      if (mounted) {
        setState(() {
          _lead = data['lead'] as LeadModel;
          _calls = data['call_logs'] as List<CallLogModel>;
          _meetings = data['meetings'] as List<MeetingModel>;
          _collisionWarning = data['collision_warning'] as String?;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString().replaceFirst('Exception: ', '');
          _loading = false;
        });
      }
    }
  }

  Future<void> _updateStage(String newStage) async {
    if (_lead == null || _lead!.stage == newStage) return;
    try {
      final updated = await ApiService.instance.updateLead(_lead!.id, {'stage': newStage});
      setState(() => _lead = updated);
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), error: true);
    }
  }

  void _snack(String msg, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: error ? AppTheme.danger : AppTheme.textPrimary,
      ),
    );
  }

  String _normalizeDigitsForWhatsApp(String rawPhone) {
    final digits = rawPhone.replaceAll(RegExp(r'\D'), '');
    if (digits.length == 10) return '91$digits';
    if (digits.length == 11 && digits.startsWith('0')) {
      return '91${digits.substring(1)}';
    }
    return digits;
  }

  Future<void> _launchCall() async {
    if (_lead == null) return;
    final cleanPhone = _lead!.phone.replaceAll(RegExp(r'[^\d+]'), '');
    if (cleanPhone.isEmpty) {
      _snack('No valid client phone number', error: true);
      return;
    }
    final uri = Uri(scheme: 'tel', path: cleanPhone);
    final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!ok) {
      _snack('Could not open dialer for $cleanPhone', error: true);
    }
  }

  Future<void> _launchWhatsApp() async {
    if (_lead == null) return;
    final digits = _normalizeDigitsForWhatsApp(_lead!.phone);
    if (digits.length < 10) {
      _snack('No valid WhatsApp number for this client', error: true);
      return;
    }
    final uri = Uri.parse('https://wa.me/$digits');
    final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!ok) {
      _snack('Could not open WhatsApp for +$digits', error: true);
    }
  }

  Future<void> _generateQuotePdf() async {
    if (_lead == null) return;
    try {
      final settings = await ApiService.instance.getSettings();
      final branding = Map<String, dynamic>.from(
        settings['company_branding'] as Map? ?? {},
      );
      await QuotePdfService.generateAndShareQuote(
        lead: _lead!,
        branding: branding,
      );
    } catch (e) {
      _snack('Could not generate PDF: $e', error: true);
    }
  }

  Future<void> _showMeetingDialog() async {
    final titleCtrl = TextEditingController(text: 'Follow-up Call');
    final notesCtrl = TextEditingController();
    DateTime selected = DateTime.now().add(const Duration(days: 1));

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Schedule Meeting / Follow-up'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: titleCtrl,
                decoration: const InputDecoration(labelText: 'Title'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: notesCtrl,
                decoration: const InputDecoration(labelText: 'Notes (optional)'),
              ),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                icon: const Icon(Icons.calendar_today, size: 16),
                label: Text(formatDateShort(selected.toIso8601String())),
                onPressed: () async {
                  final date = await showDatePicker(
                    context: ctx,
                    initialDate: selected,
                    firstDate: DateTime.now().subtract(const Duration(days: 1)),
                    lastDate: DateTime.now().add(const Duration(days: 365)),
                  );
                  if (date == null || !ctx.mounted) return;
                  final time = await showTimePicker(
                    context: ctx,
                    initialTime: TimeOfDay.fromDateTime(selected),
                  );
                  setLocal(() {
                    selected = DateTime(
                      date.year,
                      date.month,
                      date.day,
                      time?.hour ?? 10,
                      time?.minute ?? 0,
                    );
                  });
                },
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
          ],
        ),
      ),
    );
    if (ok != true || _lead == null) return;
    try {
      await ApiService.instance.createMeeting(
        leadId: _lead!.id,
        title: titleCtrl.text.trim().isEmpty ? 'Follow-up' : titleCtrl.text.trim(),
        scheduledAt: selected,
        notes: notesCtrl.text.trim(),
      );
      _snack('Meeting scheduled!');
      _load();
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), error: true);
    }
  }

  Future<void> _togglePlayAudio(CallLogModel call) async {
    try {
      if (_playingCallId == call.id && _isPlaying) {
        await _player.pause();
        return;
      }
      String? url = call.playbackUrl;
      if (url == null || url.isEmpty) {
        url = await ApiService.instance.getFreshAudioUrl(call.id);
      }
      if (url.isEmpty) {
        _snack('No playable audio URL available', error: true);
        return;
      }
      setState(() => _playingCallId = call.id);
      await _player.setUrl(url);
      await _player.play();
    } catch (e) {
      _snack('Playback failed: $e', error: true);
    }
  }

  Widget _overviewTile(String label, String value, {Color? valueColor}) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
          color: AppTheme.background,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: const TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w700,
                color: AppTheme.textMuted,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w800,
                color: valueColor ?? AppTheme.textPrimary,
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Scaffold(
        body: Center(child: CircularProgressIndicator()),
      );
    }
    if (_error != null || _lead == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Lead Details')),
        body: Center(child: Text(_error ?? 'Lead not found')),
      );
    }
    final lead = _lead!;

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(lead.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            Text(
              '${lead.leadCode} • ${lead.phone}',
              style: const TextStyle(fontSize: 11.5, color: AppTheme.textMuted, fontWeight: FontWeight.w500),
            ),
          ],
        ),
        actions: [
          PopupMenuButton<String>(
            onSelected: (v) async {
              if (v == 'spam') {
                await ApiService.instance.updateLead(
                  lead.id,
                  {'is_personal_or_spam': !lead.isPersonalOrSpam},
                );
                _load();
              }
            },
            itemBuilder: (_) => [
              PopupMenuItem(
                value: 'spam',
                child: Text(
                  lead.isPersonalOrSpam ? 'Restore to Pipeline' : 'Mark Personal / Spam',
                ),
              ),
            ],
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(14),
          children: [
            if (_collisionWarning != null && _collisionWarning!.isNotEmpty)
              Container(
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.all(11),
                decoration: BoxDecoration(
                  color: AppTheme.dangerSoft,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: const Color(0xFFFCA5A5)),
                ),
                child: Text(
                  '⚠ Team Collision Alert: $_collisionWarning',
                  style: const TextStyle(
                    color: Color(0xFF991B1B),
                    fontWeight: FontWeight.w700,
                    fontSize: 12.5,
                  ),
                ),
              ),

            // Tappable horizontal Stage Stepper
            SizedBox(
              height: 40,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: AppTheme.stages.length,
                separatorBuilder: (_, _) => const SizedBox(width: 6),
                itemBuilder: (ctx, i) {
                  final stage = AppTheme.stages[i];
                  final active = lead.stage == stage;
                  final color = AppTheme.stageColor(stage);
                  return ChoiceChip(
                    label: Text(stage),
                    selected: active,
                    onSelected: (_) => _updateStage(stage),
                    selectedColor: color.withValues(alpha: 0.16),
                    side: BorderSide(color: active ? color : AppTheme.border),
                    labelStyle: TextStyle(
                      fontSize: 12,
                      fontWeight: active ? FontWeight.w800 : FontWeight.w500,
                      color: active ? color : AppTheme.textSecondary,
                    ),
                  );
                },
              ),
            ),
            const SizedBox(height: 12),

            // Action Buttons Row
            Row(
              children: [
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: _launchCall,
                    icon: const Icon(Icons.call, size: 17),
                    label: const Text('Call'),
                    style: ElevatedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 11)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: _launchWhatsApp,
                    icon: const Icon(Icons.chat, size: 17),
                    label: const Text('WA'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.success,
                      padding: const EdgeInsets.symmetric(vertical: 11),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _showMeetingDialog,
                    icon: const Icon(Icons.event, size: 17),
                    label: const Text('Meet'),
                    style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 11)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _generateQuotePdf,
                    icon: const Icon(Icons.picture_as_pdf, size: 17, color: AppTheme.danger),
                    label: const Text('Quote'),
                    style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 11)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),

            // 2x2 Lead Overview Grid
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  children: [
                    Row(
                      children: [
                        _overviewTile('STAGE', lead.stage, valueColor: AppTheme.stageColor(lead.stage)),
                        const SizedBox(width: 8),
                        _overviewTile('VALUE', formatInr(lead.dealValue), valueColor: AppTheme.success),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        _overviewTile('OWNER', lead.ownerName ?? 'Unassigned'),
                        const SizedBox(width: 8),
                        _overviewTile(
                          'SENTIMENT / URGENCY',
                          '${lead.sentiment ?? '—'} • ${lead.urgency ?? '—'}',
                          valueColor: AppTheme.sentimentColor(lead.sentiment),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),

            // Last Promise callout
            if (lead.lastPromise != null && lead.lastPromise!.isNotEmpty) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.warningSoft,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: const Color(0xFFFDE047)),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.star_rounded, color: Color(0xFFCA8A04)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'LAST PROMISE / PRICE QUOTED',
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                              color: Color(0xFF854D0E),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            lead.lastPromise!,
                            style: const TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFF713F12),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],

            // AI Call Summary & Requirements Card
            const SizedBox(height: 12),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'AI Summary & Requirements',
                      style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      lead.lastSummary != null && lead.lastSummary!.isNotEmpty
                          ? lead.lastSummary!
                              .split('\n')
                              .where((s) => s.trim().isNotEmpty)
                              .map((s) => '• ${s.trim()}')
                              .join('\n')
                          : 'No AI summary captured yet.',
                      style: const TextStyle(fontSize: 13, height: 1.45, color: AppTheme.textPrimary),
                    ),
                    if (lead.requirements.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      const Text(
                        'Requirements',
                        style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5, color: AppTheme.textSecondary),
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: lead.requirements
                            .map((r) => Chip(
                                  label: Text(r, style: const TextStyle(fontSize: 11.5)),
                                  backgroundColor: AppTheme.primarySoft,
                                  side: BorderSide.none,
                                  visualDensity: VisualDensity.compact,
                                ))
                            .toList(),
                      ),
                    ],
                    if (lead.painPoints.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      const Text(
                        'Pain Points',
                        style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5, color: AppTheme.textSecondary),
                      ),
                      const SizedBox(height: 6),
                      ...lead.painPoints.map(
                        (p) => Padding(
                          padding: const EdgeInsets.only(bottom: 3),
                          child: Text(
                            '• $p',
                            style: const TextStyle(fontSize: 12.5, color: AppTheme.danger),
                          ),
                        ),
                      ),
                    ],
                    if (lead.nextAction != null && lead.nextAction!.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(9),
                        decoration: BoxDecoration(
                          color: AppTheme.primarySoft,
                          borderRadius: BorderRadius.circular(9),
                        ),
                        child: Text(
                          'Next Action: ${lead.nextAction!}',
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: AppTheme.primaryDark,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),

            // Upcoming / Overdue Meetings
            if (_meetings.isNotEmpty) ...[
              const SizedBox(height: 14),
              const Text(
                'MEETINGS & FOLLOW-UPS',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: AppTheme.textMuted,
                  letterSpacing: 0.6,
                ),
              ),
              const SizedBox(height: 8),
              ..._meetings.map(
                (m) => Card(
                  margin: const EdgeInsets.only(bottom: 8),
                  child: ListTile(
                    leading: Icon(
                      Icons.event,
                      color: m.isOverdue ? AppTheme.danger : AppTheme.primary,
                    ),
                    title: Text(m.title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                    subtitle: Text(
                      '${formatDateShort(m.scheduledAt)}${m.notes != null && m.notes!.isNotEmpty ? '\n${m.notes}' : ''}',
                      style: const TextStyle(fontSize: 12),
                    ),
                    trailing: m.isOverdue
                        ? const Chip(
                            label: Text('Overdue', style: TextStyle(fontSize: 10, color: AppTheme.danger)),
                            backgroundColor: AppTheme.dangerSoft,
                            side: BorderSide.none,
                          )
                        : null,
                  ),
                ),
              ),
            ],

            // Unified Timeline
            const SizedBox(height: 14),
            const Text(
              'UNIFIED CALL & MESSAGE TIMELINE',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                color: AppTheme.textMuted,
                letterSpacing: 0.6,
              ),
            ),
            const SizedBox(height: 8),
            if (_calls.isEmpty)
              const Card(
                child: Padding(
                  padding: EdgeInsets.all(20),
                  child: Text(
                    'No call logs or WhatsApp messages attached yet.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: AppTheme.textMuted, fontSize: 12.5),
                  ),
                ),
              )
            else
              ..._calls.map((c) {
                final expanded = _expandedTranscripts.contains(c.id);
                final isThisPlaying = _playingCallId == c.id && _isPlaying;
                return Card(
                  margin: const EdgeInsets.only(bottom: 10),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              c.source == 'whatsapp_text'
                                  ? Icons.chat_bubble_outline
                                  : c.source == 'voice_note'
                                      ? Icons.mic
                                      : Icons.call,
                              size: 18,
                              color: AppTheme.primary,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                '${c.source.replaceAll('_', ' ').toUpperCase()} • ${c.direction}',
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                              ),
                            ),
                            Text(
                              formatDateShort(c.createdAt),
                              style: const TextStyle(fontSize: 11, color: AppTheme.textMuted),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          children: [
                            if (c.durationSeconds > 0)
                              _badge(formatDuration(c.durationSeconds)),
                            if (c.languageDetected != null)
                              _badge('lang: ${c.languageDetected}'),
                            if (c.sttProvider != null)
                              _badge('stt: ${c.sttProvider}'),
                            if (c.llmProvider != null)
                              _badge('llm: ${c.llmProvider}'),
                          ],
                        ),
                        if (c.audioUrl != null && c.audioUrl!.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          OutlinedButton.icon(
                            onPressed: () => _togglePlayAudio(c),
                            icon: Icon(isThisPlaying ? Icons.pause : Icons.play_arrow),
                            label: Text(isThisPlaying ? 'Pause Recording' : 'Play Recording'),
                          ),
                        ],
                        if (c.transcript != null && c.transcript!.trim().isNotEmpty) ...[
                          const SizedBox(height: 8),
                          if (!expanded)
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(8),
                              decoration: BoxDecoration(
                                color: AppTheme.background,
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                c.transcript!.trim(),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontSize: 12, color: AppTheme.textSecondary),
                              ),
                            ),
                          Row(
                            children: [
                              TextButton.icon(
                                onPressed: () {
                                  setState(() {
                                    if (expanded) {
                                      _expandedTranscripts.remove(c.id);
                                    } else {
                                      _expandedTranscripts.add(c.id);
                                    }
                                  });
                                },
                                icon: Icon(
                                  expanded ? Icons.expand_less : Icons.expand_more,
                                  size: 18,
                                ),
                                label: Text(
                                  expanded ? 'Hide Transcript' : 'View Full Transcript',
                                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                                ),
                              ),
                              const Spacer(),
                              IconButton(
                                icon: const Icon(Icons.copy, size: 18, color: AppTheme.textSecondary),
                                tooltip: 'Copy transcript',
                                onPressed: () {
                                  Clipboard.setData(ClipboardData(text: c.transcript!));
                                  _snack('Transcript copied to clipboard!');
                                },
                              ),
                            ],
                          ),
                          if (expanded)
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: AppTheme.background,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: AppTheme.border),
                              ),
                              child: SelectableText(
                                c.transcript!,
                                style: const TextStyle(fontSize: 12.5, height: 1.45),
                              ),
                            ),
                        ] else ...[
                          const SizedBox(height: 8),
                          OutlinedButton.icon(
                            onPressed: _retryingAudio ? null : () => _retryTranscribeForCall(c),
                            icon: const Icon(Icons.auto_awesome, size: 16),
                            label: Text(_retryingAudio ? 'Processing...' : 'Transcribe / Attach Audio'),
                          ),
                        ],
                      ],
                    ),
                  ),
                );
              }),
          ],
        ),
      ),
    );
  }

  Future<void> _retryTranscribeForCall(CallLogModel call) async {
    if (_lead == null || _retryingAudio) return;
    final files = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['mp3', 'm4a', 'wav', 'amr', 'aac', 'ogg', '3gp'],
    );
    if (files.isEmpty || files.first.path == null || !mounted) return;

    setState(() => _retryingAudio = true);
    _snack('Uploading audio & converting speech to text...');
    try {
      await ApiService.instance.uploadCallAudio(
        audioFile: File(files.first.path!),
        phone: _lead!.phone,
        direction: call.direction,
        durationSeconds: call.durationSeconds,
        source: call.source,
        callLogId: call.id,
      );
      if (!mounted) return;
      _expandedTranscripts.add(call.id);
      _snack('Transcript & AI summary updated!');
      await _load();
    } catch (e) {
      if (!mounted) return;
      _snack(e.toString().replaceFirst('Exception: ', ''), error: true);
    } finally {
      if (mounted) setState(() => _retryingAudio = false);
    }
  }

  Widget _badge(String text) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: AppTheme.background,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: AppTheme.border),
      ),
      child: Text(text, style: const TextStyle(fontSize: 10.5, color: AppTheme.textSecondary)),
    );
  }
}
