import 'dart:io';
import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:record/record.dart';
import '../models/crm_models.dart';
import '../services/api_service.dart';
import '../theme/app_theme.dart';
import 'lead_detail_screen.dart';

class PipelineScreen extends StatefulWidget {
  const PipelineScreen({super.key});

  @override
  State<PipelineScreen> createState() => PipelineScreenState();
}

class PipelineScreenState extends State<PipelineScreen> with WidgetsBindingObserver {
  DashboardStats? _stats;
  List<LeadModel> _leads = [];
  bool _loading = true;
  String? _error;
  String _selectedStage = 'All';
  final _searchCtrl = TextEditingController();

  // Walk-in Voice Note recorder
  final _recorder = AudioRecorder();
  bool _isRecording = false;
  DateTime? _recordStartedAt;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _hydrateFromCacheThenRefresh();
  }

  Future<void> _hydrateFromCacheThenRefresh() async {
    final cachedStats = await ApiService.instance.getCachedStats();
    final cachedLeads = await ApiService.instance.getCachedLeads();
    if (mounted && (cachedStats != null || cachedLeads.isNotEmpty)) {
      setState(() {
        _stats = cachedStats ?? _stats;
        _leads = cachedLeads.isNotEmpty ? cachedLeads : _leads;
        _loading = false;
      });
    }
    await refreshAll();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _searchCtrl.dispose();
    _recorder.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      refreshAll();
    }
  }

  Future<void> refreshAll() async {
    setState(() {
      _error = null;
    });
    try {
      final results = await Future.wait([
        ApiService.instance.getDashboardStats(),
        ApiService.instance.getLeads(
          stage: _selectedStage,
          search: _searchCtrl.text,
        ),
      ]);
      if (mounted) {
        setState(() {
          _stats = results[0] as DashboardStats;
          _leads = results[1] as List<LeadModel>;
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

  Future<void> _toggleVoiceNote() async {
    if (_isRecording) {
      final path = await _recorder.stop();
      final duration = _recordStartedAt != null
          ? DateTime.now().difference(_recordStartedAt!).inSeconds
          : 0;
      setState(() {
        _isRecording = false;
        _recordStartedAt = null;
      });
      if (path == null || !mounted) return;
      _promptAttachVoiceNote(File(path), duration);
    } else {
      final micStatus = await Permission.microphone.request();
      if (!micStatus.isGranted) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Microphone permission required for voice notes')),
          );
        }
        return;
      }
      final dir = await getTemporaryDirectory();
      final filePath =
          '${dir.path}/voice_note_${DateTime.now().millisecondsSinceEpoch}.m4a';
      await _recorder.start(
        const RecordConfig(encoder: AudioEncoder.aacLc),
        path: filePath,
      );
      setState(() {
        _isRecording = true;
        _recordStartedAt = DateTime.now();
      });
    }
  }

  Future<void> _promptAttachVoiceNote(File file, int durationSec) async {
    final phoneCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Upload Walk-in Voice Note'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Recorded ${formatDuration(durationSec)}. Enter the client phone number to attach & run AI summary.'),
            const SizedBox(height: 12),
            TextField(
              controller: phoneCtrl,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(
                labelText: 'Client Phone Number',
                hintText: '+9198XXXXXXXX',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Discard')),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Upload & Analyze'),
          ),
        ],
      ),
    );
    final enteredPhone = phoneCtrl.text.trim();
    phoneCtrl.dispose();
    if (ok != true || enteredPhone.isEmpty || !mounted) return;

    try {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Uploading voice note & converting speech to text...')),
      );
      final res = await ApiService.instance.uploadCallAudio(
        audioFile: file,
        phone: enteredPhone,
        direction: 'outgoing',
        durationSeconds: durationSec,
        source: 'voice_note',
      );
      if (!mounted) return;
      final leadId = res['lead']?['id']?.toString() ?? '';
      final callId = res['call_log']?['id']?.toString();
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Voice note transcribed & AI summary saved!'),
          backgroundColor: AppTheme.success,
        ),
      );
      await refreshAll();
      if (mounted && leadId.isNotEmpty) {
        await Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => LeadDetailScreen(leadId: leadId, autoExpandCallId: callId),
          ),
        );
        refreshAll();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e.toString().replaceFirst('Exception: ', '')),
            backgroundColor: AppTheme.danger,
          ),
        );
      }
    }
  }

  Widget _kpiCard(String label, String value, IconData icon, Color color) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
        decoration: BoxDecoration(
          color: AppTheme.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, size: 15, color: color),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    label,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w600,
                      color: AppTheme.textMuted,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 5),
            Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w800,
                color: AppTheme.textPrimary,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _leadCard(LeadModel lead) {
    final sColor = AppTheme.sentimentColor(lead.sentiment);
    final stColor = AppTheme.stageColor(lead.stage);
    return Card(
      key: ValueKey(lead.id),
      margin: const EdgeInsets.only(bottom: 10),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () async {
          await Navigator.of(context).push(
            MaterialPageRoute(
              builder: (_) => LeadDetailScreen(leadId: lead.id),
            ),
          );
          refreshAll();
        },
        child: Padding(
          padding: const EdgeInsets.all(13),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    radius: 20,
                    backgroundColor: AppTheme.primarySoft,
                    child: Text(
                      lead.initials,
                      style: const TextStyle(
                        color: AppTheme.primaryDark,
                        fontWeight: FontWeight.w800,
                        fontSize: 13.5,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                lead.name,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 15,
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              lead.leadCode,
                              style: const TextStyle(
                                fontSize: 11,
                                color: AppTheme.textMuted,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                        Text(
                          lead.phone,
                          style: const TextStyle(fontSize: 12, color: AppTheme.textSecondary),
                        ),
                      ],
                    ),
                  ),
                  Text(
                    formatInr(lead.dealValue),
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 14.5,
                      color: AppTheme.success,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 9),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: stColor.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      lead.stage,
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: stColor,
                      ),
                    ),
                  ),
                  if (lead.sentiment != null)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: sColor.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        '● ${lead.sentiment}',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: sColor,
                        ),
                      ),
                    ),
                  if (lead.ownerName != null && lead.ownerName!.isNotEmpty)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: AppTheme.background,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: AppTheme.border),
                      ),
                      child: Text(
                        lead.ownerName!,
                        style: const TextStyle(fontSize: 11, color: AppTheme.textSecondary),
                      ),
                    ),
                  if (lead.callCount > 0 || (lead.lastTalkedAt != null && lead.lastTalkedAt!.isNotEmpty))
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: AppTheme.background,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: AppTheme.border),
                      ),
                      child: Text(
                        '${lead.lastDirection == 'missed' ? 'Missed' : lead.lastDirection == 'outgoing' ? 'Out' : 'In'} • ${lead.callCount} call${lead.callCount == 1 ? '' : 's'} • ${formatDateShort(lead.lastTalkedAt)}',
                        style: const TextStyle(fontSize: 10.5, color: AppTheme.textMuted),
                      ),
                    ),
                ],
              ),
              if (lead.lastPromise != null && lead.lastPromise!.isNotEmpty) ...[
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
                  decoration: BoxDecoration(
                    color: AppTheme.warningSoft,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    '★ ${lead.lastPromise!}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF854D0E),
                    ),
                  ),
                ),
              ] else if (lead.lastSummary != null && lead.lastSummary!.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  lead.lastSummary!.split('\n').first,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, color: AppTheme.textSecondary),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _showAddLeadDialog() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final valueCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add New Lead'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: nameCtrl,
              decoration: const InputDecoration(labelText: 'Client Name'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: phoneCtrl,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(
                labelText: 'Phone Number',
                hintText: '+919825011223',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: valueCtrl,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Estimated Value (₹)'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Create')),
        ],
      ),
    );
    if (ok != true || phoneCtrl.text.trim().isEmpty) return;
    try {
      await ApiService.instance.createLead(
        phone: phoneCtrl.text.trim(),
        name: nameCtrl.text.trim().isEmpty ? 'Unknown Caller' : nameCtrl.text.trim(),
        dealValue: double.tryParse(valueCtrl.text.trim()) ?? 0,
      );
      refreshAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final stages = ['All', ...AppTheme.stages];

    return Scaffold(
      appBar: AppBar(
        title: const Text('Pipeline'),
        actions: [
          IconButton(
            icon: const Icon(Icons.person_add_alt_1_outlined),
            tooltip: 'Add lead',
            onPressed: _showAddLeadDialog,
          ),
          IconButton(
            icon: const Icon(Icons.sync),
            tooltip: 'Sync team leads',
            onPressed: refreshAll,
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _toggleVoiceNote,
        backgroundColor: _isRecording ? AppTheme.danger : AppTheme.primary,
        foregroundColor: Colors.white,
        icon: Icon(_isRecording ? Icons.stop : Icons.mic),
        label: Text(_isRecording ? 'Stop Note' : 'Voice Note'),
      ),
      body: RefreshIndicator(
        onRefresh: refreshAll,
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // KPI Strip
                    Row(
                      children: [
                        _kpiCard(
                          'Leads',
                          '${_stats?.totalLeads ?? 0}',
                          Icons.people_outline,
                          AppTheme.primary,
                        ),
                        const SizedBox(width: 8),
                        _kpiCard(
                          'Pipeline',
                          formatInr(_stats?.pipelineValue ?? 0),
                          Icons.currency_rupee,
                          AppTheme.success,
                        ),
                        const SizedBox(width: 8),
                        _kpiCard(
                          'Calls Today',
                          '${_stats?.callsToday ?? 0}',
                          Icons.call_outlined,
                          const Color(0xFF7C3AED),
                        ),
                        const SizedBox(width: 8),
                        _kpiCard(
                          'Overdue',
                          '${_stats?.followupsOverdue ?? 0}',
                          Icons.schedule,
                          AppTheme.danger,
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _searchCtrl,
                      decoration: InputDecoration(
                        hintText: 'Search name, phone, or LD-0001...',
                        prefixIcon: const Icon(Icons.search),
                        suffixIcon: _searchCtrl.text.isNotEmpty
                            ? IconButton(
                                icon: const Icon(Icons.clear),
                                onPressed: () {
                                  _searchCtrl.clear();
                                  refreshAll();
                                },
                              )
                            : null,
                        isDense: true,
                      ),
                      onSubmitted: (_) => refreshAll(),
                      onChanged: (v) {
                        if (v.isEmpty) refreshAll();
                      },
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 38,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: stages.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 6),
                        itemBuilder: (ctx, i) {
                          final stage = stages[i];
                          final selected = _selectedStage == stage;
                          return ChoiceChip(
                            label: Text(stage),
                            selected: selected,
                            onSelected: (_) {
                              setState(() => _selectedStage = stage);
                              refreshAll();
                            },
                            selectedColor: AppTheme.primarySoft,
                            labelStyle: TextStyle(
                              fontSize: 12,
                              fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                              color: selected ? AppTheme.primaryDark : AppTheme.textSecondary,
                            ),
                            side: BorderSide(color: selected ? AppTheme.primary : AppTheme.border),
                          );
                        },
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.dangerSoft,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                _error!,
                                style: const TextStyle(color: AppTheme.danger, fontSize: 12.5),
                              ),
                            ),
                            const SizedBox(width: 8),
                            TextButton(
                              onPressed: refreshAll,
                              child: const Text('Retry'),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            if (_loading)
              const SliverToBoxAdapter(
                child: Padding(
                  padding: EdgeInsets.all(40),
                  child: Center(child: CircularProgressIndicator()),
                ),
              )
            else if (_leads.isEmpty)
              const SliverPadding(
                padding: EdgeInsets.fromLTRB(14, 0, 14, 90),
                sliver: SliverToBoxAdapter(
                  child: Card(
                    child: Padding(
                      padding: EdgeInsets.all(28),
                      child: Column(
                        children: [
                          Icon(Icons.inbox_outlined, size: 42, color: AppTheme.textMuted),
                          SizedBox(height: 8),
                          Text(
                            'No leads found',
                            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                          ),
                          SizedBox(height: 4),
                          Text(
                            'Incoming calls, voice notes, and uploaded call recordings will appear here automatically.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12.5, color: AppTheme.textMuted),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              )
            else
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 0, 14, 90),
                sliver: SliverList.builder(
                  itemCount: _leads.length,
                  itemBuilder: (_, index) => _leadCard(_leads[index]),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
