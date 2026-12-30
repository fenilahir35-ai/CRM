import 'dart:async';
import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:just_audio/just_audio.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/crm_models.dart';
import '../services/api_service.dart';
import '../services/meeting_reminder_service.dart';
import '../services/quote_pdf_service.dart';
import '../theme/app_theme.dart';
import '../utils/error_messages.dart';
import '../utils/smooth_route.dart';

class LeadDetailScreen extends StatefulWidget {
  final String leadId;
  final bool openMeetingOnLoad;
  final String? autoExpandCallId;
  final String? highlightCallId;
  const LeadDetailScreen({
    super.key,
    required this.leadId,
    this.openMeetingOnLoad = false,
    this.autoExpandCallId,
    this.highlightCallId,
  });

  @override
  State<LeadDetailScreen> createState() => _LeadDetailScreenState();
}

class _LeadDetailScreenState extends State<LeadDetailScreen>
    with SingleTickerProviderStateMixin {
  LeadModel? _lead;
  List<LeadProjectModel> _projects = [];
  String? _selectedProjectId;

  List<CallLogModel> _calls = [];
  String _callFilter = 'all'; // all | answered | missed
  int _callsTotal = 0;
  bool _callsHasMore = false;
  bool _loadingMoreCalls = false;

  LeadProjectModel? get _selectedProject {
    final activeList = _projects.where((p) => p.isActiveGroup).toList();
    if (activeList.isEmpty) return null;
    if (_selectedProjectId != null) {
      final hit = activeList.where((p) => p.id == _selectedProjectId);
      if (hit.isNotEmpty) return hit.first;
    }
    return activeList.first;
  }

  List<LeadProjectModel> get _activeProjects =>
      _projects.where((p) => p.isActiveGroup).toList();

  List<LeadProjectModel> get _completedProjects =>
      _projects.where((p) => !p.isActiveGroup).toList();

  List<MeetingModel> _meetings = [];
  int _meetingsTotal = 0;
  bool _meetingsHasMore = false;
  bool _loadingMoreMeetings = false;

  String? _collisionWarning;
  bool _loading = true;
  String? _error;

  // 0 = Active Project, 1 = Call Logs, 2 = Meetings, 3 = History
  int _selectedTab = 0;

  final _player = AudioPlayer();
  StreamSubscription<PlayerState>? _playerSub;
  String? _playingCallId;
  bool _isPlaying = false;
  final Set<String> _expandedTranscripts = {};
  final Set<String> _expandedPastProjects = {};
  bool _retryingAudio = false;

  // 3-blink highlight animation for newly uploaded/transcribed call log
  late final AnimationController _blinkCtrl;
  String? _activeHighlightCallId;
  int _blinkCyclesDone = 0;
  final Map<String, GlobalKey> _callCardKeys = {};

  @override
  void initState() {
    super.initState();
    if (widget.autoExpandCallId != null && widget.autoExpandCallId!.isNotEmpty) {
      _expandedTranscripts.add(widget.autoExpandCallId!);
    }
    if ((widget.highlightCallId != null && widget.highlightCallId!.isNotEmpty) ||
        (widget.autoExpandCallId != null && widget.autoExpandCallId!.isNotEmpty)) {
      _selectedTab = 1; // Jump straight to Call Logs tab
    }
    _activeHighlightCallId = widget.highlightCallId;
    _blinkCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 460),
    );
    _blinkCtrl.addStatusListener((status) {
      if (!mounted || _activeHighlightCallId == null) return;
      if (status == AnimationStatus.completed) {
        _blinkCtrl.reverse();
      } else if (status == AnimationStatus.dismissed) {
        _blinkCyclesDone += 1;
        if (_blinkCyclesDone < 3) {
          _blinkCtrl.forward();
        } else {
          setState(() => _activeHighlightCallId = null);
        }
      }
    });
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
      if (_activeHighlightCallId != null && mounted) {
        _triggerScrollAndBlink(_activeHighlightCallId!);
      }
    });
  }

  void _triggerScrollAndBlink(String callId) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final key = _callCardKeys[callId];
      final ctx = key?.currentContext;
      if (ctx != null) {
        Scrollable.ensureVisible(
          ctx,
          duration: const Duration(milliseconds: 450),
          curve: Curves.easeInOut,
          alignment: 0.2,
        );
      }
      _blinkCyclesDone = 0;
      _blinkCtrl.forward(from: 0);
    });
  }

  @override
  void dispose() {
    _blinkCtrl.dispose();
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
          _projects = (data['projects'] as List?)?.cast<LeadProjectModel>() ?? [];
          if (_selectedProjectId == null ||
              !_projects.any((p) => p.id == _selectedProjectId && p.isActiveGroup)) {
            final firstActive = _projects.where((p) => p.isActiveGroup);
            _selectedProjectId = firstActive.isNotEmpty ? firstActive.first.id : null;
          }
          _calls = data['call_logs'] as List<CallLogModel>;
          _callsTotal = data['calls_total'] as int;
          _callsHasMore = data['calls_has_more'] == true;
          _meetings = data['meetings'] as List<MeetingModel>;
          _meetingsTotal = data['meetings_total'] as int;
          _meetingsHasMore = data['meetings_has_more'] == true;
          _collisionWarning = data['collision_warning'] as String?;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = friendlyErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  Future<void> _setCallFilter(String nextFilter) async {
    if (_callFilter == nextFilter || _lead == null) return;
    setState(() {
      _callFilter = nextFilter;
      _loadingMoreCalls = true;
    });
    try {
      final page = await ApiService.instance.getLeadCallsPage(
        _lead!.id,
        limit: 15,
        offset: 0,
        status: nextFilter,
      );
      if (!mounted) return;
      setState(() {
        _calls = page['items'] as List<CallLogModel>;
        _callsTotal = page['total'] as int;
        _callsHasMore = page['hasMore'] == true;
      });
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    } finally {
      if (mounted) setState(() => _loadingMoreCalls = false);
    }
  }

  Future<void> _loadMoreCalls() async {
    if (_loadingMoreCalls || !_callsHasMore || _lead == null) return;
    setState(() => _loadingMoreCalls = true);
    try {
      final page = await ApiService.instance.getLeadCallsPage(
        _lead!.id,
        limit: 15,
        offset: _calls.length,
        status: _callFilter,
      );
      if (!mounted) return;
      setState(() {
        final more = page['items'] as List<CallLogModel>;
        final existingIds = _calls.map((c) => c.id).toSet();
        _calls.addAll(more.where((c) => !existingIds.contains(c.id)));
        _callsTotal = page['total'] as int;
        _callsHasMore = page['hasMore'] == true;
      });
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    } finally {
      if (mounted) setState(() => _loadingMoreCalls = false);
    }
  }

  Future<void> _loadMoreMeetings() async {
    if (_loadingMoreMeetings || !_meetingsHasMore || _lead == null) return;
    setState(() => _loadingMoreMeetings = true);
    try {
      final page = await ApiService.instance.getLeadMeetingsPage(
        _lead!.id,
        limit: 10,
        offset: _meetings.length,
      );
      if (!mounted) return;
      setState(() {
        final more = page['items'] as List<MeetingModel>;
        final existingIds = _meetings.map((m) => m.id).toSet();
        _meetings.addAll(more.where((m) => !existingIds.contains(m.id)));
        _meetingsTotal = page['total'] as int;
        _meetingsHasMore = page['hasMore'] == true;
      });
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    } finally {
      if (mounted) setState(() => _loadingMoreMeetings = false);
    }
  }

  void _snack(String msg, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: error
            ? AppTheme.danger
            : (AppTheme.isDark(context)
                ? const Color(0xFF334155)
                : AppTheme.textPrimary),
      ),
    );
  }

  Future<void> _syncLeadState(LeadModel updated) async {
    if (!mounted) return;
    setState(() => _lead = updated);
    await ApiService.instance.syncSingleLeadToNativeCache(updated);
    ApiService.instance.notifyDataChanged();
  }

  Future<void> _updateStage(String newStage) async {
    if (_lead == null || _lead!.stage == newStage) return;
    try {
      final updated =
          await ApiService.instance.updateLead(_lead!.id, {'stage': newStage});
      await _syncLeadState(updated);
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  Future<void> _showEditBudgetDialog() async {
    if (_lead == null) return;
    final proj = _selectedProject;
    final currentVal = proj?.dealValue ?? _lead!.dealValue;
    final initialDigits = currentVal > 0 ? currentVal.round().toString() : '';
    final budgetCtrl = TextEditingController(text: initialDigits);
    String? inlineError;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Edit Budget'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: budgetCtrl,
                autofocus: true,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration: InputDecoration(
                  labelText: 'Budget / Deal Value (₹)',
                  prefixText: '₹ ',
                  hintText: 'e.g. 125000',
                  errorText: inlineError,
                ),
                onChanged: (_) {
                  if (inlineError != null) setLocal(() => inlineError = null);
                },
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: () {
                final raw = budgetCtrl.text.trim();
                final val = int.tryParse(raw);
                if (raw.isEmpty || val == null || val < 0) {
                  setLocal(() => inlineError = 'Enter a valid number (0 or higher).');
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    final newVal = double.tryParse(budgetCtrl.text.trim());
    budgetCtrl.dispose();
    if (saved != true || newVal == null || _lead == null) return;
    try {
      if (proj != null) {
        await ApiService.instance.updateProject(proj.id, {'deal_value': newVal});
        await _load();
        ApiService.instance.notifyDataChanged();
      } else {
        final updated =
            await ApiService.instance.updateLead(_lead!.id, {'deal_value': newVal});
        await _syncLeadState(updated);
      }
      _snack('Budget updated to ${formatInr(newVal)}.');
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    }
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
    if (!ok) _snack('Could not open dialer for $cleanPhone', error: true);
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
    if (!ok) _snack('Could not open WhatsApp for +$digits', error: true);
  }

  Future<void> _sendQuotationOnWhatsApp() async {
    if (_lead == null) return;
    final lead = _lead!;
    if (lead.phone.replaceAll(RegExp(r'\D'), '').length < 10) {
      _snack('No valid phone number saved for this client.', error: true);
      return;
    }
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        content: Row(
          children: [
            const CircularProgressIndicator(),
            const SizedBox(width: 16),
            Expanded(
              child: Text(
                'Generating Quotation PDF...',
                style: TextStyle(color: AppTheme.primaryTextColor(ctx)),
              ),
            ),
          ],
        ),
      ),
    );
    try {
      Map<String, dynamic> branding = {};
      try {
        final settings = await ApiService.instance.getSettings();
        branding = Map<String, dynamic>.from(
          settings['company_branding'] as Map? ?? {},
        );
      } catch (_) {}
      final proj = _selectedProject;
      final scopedLead = proj == null
          ? lead
          : LeadModel(
              id: lead.id,
              leadCode: lead.leadCode,
              phone: lead.phone,
              name: lead.name,
              stage: proj.stage,
              dealValue: proj.dealValue,
              previousDealValue: proj.previousDealValue,
              ownerId: lead.ownerId,
              ownerName: lead.ownerName,
              currentProjectTitle: proj.title,
              projectHistory: lead.projectHistory,
              lastSummary: proj.summary,
              lastPromise: proj.lastPromise,
              sentiment: lead.sentiment,
              urgency: lead.urgency,
              requirements: proj.requirements,
              painPoints: const [],
              nextAction: proj.nextAction,
              isPersonalOrSpam: lead.isPersonalOrSpam,
            );
      await QuotePdfService.generateAndShareQuote(
        lead: scopedLead,
        branding: branding,
      );
      if (mounted) Navigator.of(context, rootNavigator: true).pop();
    } catch (e) {
      if (mounted) Navigator.of(context, rootNavigator: true).pop();
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  Future<void> _confirmToggleSpam(LeadModel lead) async {
    final markingSpam = !lead.isPersonalOrSpam;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(markingSpam ? 'Mark as Personal / Spam?' : 'Remove from Spam?'),
        content: Text(
          markingSpam
              ? 'Are you sure you want to mark ${lead.name} as personal/spam? Calls from this number won\'t trigger popups or auto-replies.'
              : 'Restore ${lead.name} back to active leads?',
          style: TextStyle(fontSize: 14, color: AppTheme.secondaryText(ctx)),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: markingSpam ? AppTheme.danger : AppTheme.success,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(markingSpam ? 'Confirm' : 'Restore'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      final updated = await ApiService.instance.setLeadSpam(lead.id, markingSpam);
      await _syncLeadState(updated);
      _snack(markingSpam ? 'Marked as Personal / Spam.' : 'Restored to active leads.');
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  Future<void> _showNewProjectSheet() async {
    if (_lead == null) return;
    final titleCtrl = TextEditingController();
    final budgetCtrl = TextEditingController();
    final summaryCtrl = TextEditingController();
    final reqCtrl = TextEditingController();
    String status = 'active';
    String stage = 'New';
    bool saving = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            18,
            20,
            MediaQuery.of(ctx).viewInsets.bottom + 20,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'New Project',
                  style: TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.primaryTextColor(ctx),
                  ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: titleCtrl,
                  autofocus: true,
                  decoration: const InputDecoration(labelText: 'Project Title *'),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: status,
                  decoration: const InputDecoration(labelText: 'Status'),
                  items: const [
                    DropdownMenuItem(value: 'active', child: Text('Active')),
                    DropdownMenuItem(value: 'upcoming', child: Text('Upcoming')),
                    DropdownMenuItem(value: 'on_hold', child: Text('On Hold')),
                  ],
                  onChanged: (v) {
                    if (v != null) setLocal(() => status = v);
                  },
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: stage,
                  decoration: const InputDecoration(labelText: 'Stage'),
                  items: AppTheme.stages
                      .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                      .toList(),
                  onChanged: (v) {
                    if (v != null) setLocal(() => stage = v);
                  },
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: budgetCtrl,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(
                    labelText: 'Budget (₹)',
                    prefixText: '₹ ',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: reqCtrl,
                  decoration: const InputDecoration(labelText: 'Initial Requirement (optional)'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: summaryCtrl,
                  maxLines: 2,
                  decoration: const InputDecoration(labelText: 'Summary Note (optional)'),
                ),
                const SizedBox(height: 18),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          final cleanTitle = titleCtrl.text.trim();
                          if (cleanTitle.isEmpty) {
                            ScaffoldMessenger.of(ctx).showSnackBar(
                              const SnackBar(content: Text('Project title is required.')),
                            );
                            return;
                          }
                          setLocal(() => saving = true);
                          try {
                            final reqs = reqCtrl.text.trim().isNotEmpty
                                ? [reqCtrl.text.trim()]
                                : const <String>[];
                            final created = await ApiService.instance.createProject(
                              leadId: _lead!.id,
                              title: cleanTitle,
                              status: status,
                              stage: stage,
                              dealValue: double.tryParse(budgetCtrl.text.trim()) ?? 0,
                              summary: summaryCtrl.text.trim().isEmpty
                                  ? null
                                  : summaryCtrl.text.trim(),
                              requirements: reqs,
                            );
                            if (!mounted) return;
                            setState(() {
                              _projects.insert(0, created);
                              _selectedProjectId = created.id;
                            });
                            if (ctx.mounted) Navigator.pop(ctx);
                            _snack('Project "${created.title}" created.');
                            _load();
                          } catch (e) {
                            setLocal(() => saving = false);
                            if (ctx.mounted) {
                              ScaffoldMessenger.of(ctx).showSnackBar(
                                SnackBar(content: Text(friendlyErrorMessage(e))),
                              );
                            }
                          }
                        },
                  child: Text(saving ? 'Creating...' : 'Create Project'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    titleCtrl.dispose();
    budgetCtrl.dispose();
    summaryCtrl.dispose();
    reqCtrl.dispose();
  }

  Future<void> _showAssignProjectDialog(CallLogModel call) async {
    if (_projects.isEmpty) return;
    final picked = await showDialog<String?>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('Assign Call to Project'),
        children: [
          ..._projects.map(
            (p) => SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx, p.id),
              child: Row(
                children: [
                  Icon(
                    call.projectId == p.id ? Icons.radio_button_checked : Icons.radio_button_unchecked,
                    size: 18,
                    color: AppTheme.primary,
                  ),
                  const SizedBox(width: 10),
                  Expanded(child: Text(p.title)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
    if (picked == null || picked == call.projectId) return;
    try {
      await ApiService.instance.assignCallProject(call.id, picked);
      _snack('Call linked to project.');
      _load();
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  String _cleanClientOnlyTranscript(String raw) {
    final lines = raw.split('\n').map((l) => l.trim()).where((l) => l.isNotEmpty);
    final kept = <String>[];
    for (final line in lines) {
      final lower = line.toLowerCase();
      // Hide blank/silent sales-rep lines
      if (RegExp(r'^(you|me|sales|sales rep|agent|speaker 1)\s*:\s*([\.\-\s]*|\[silence\]|none)?$').hasMatch(lower)) {
        continue;
      }
      kept.add(line);
    }
    return kept.isNotEmpty ? kept.join('\n') : raw.trim();
  }

  Future<void> _showEditActiveProjectSheet() async {
    final proj = _selectedProject;
    if (proj == null) {
      _showNewProjectSheet();
      return;
    }
    final titleCtrl = TextEditingController(text: proj.title);
    final budgetCtrl = TextEditingController(
      text: proj.dealValue > 0 ? proj.dealValue.round().toString() : '',
    );
    final summaryCtrl = TextEditingController(text: proj.summary ?? '');
    final promiseCtrl = TextEditingController(text: proj.lastPromise ?? '');
    final nextActionCtrl = TextEditingController(text: proj.nextAction ?? '');
    final addReqCtrl = TextEditingController();
    final reqList = List<String>.from(proj.requirements);
    String stage = proj.stage;
    String status = proj.status;
    bool saving = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Container(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(ctx).size.height * 0.90,
          ),
          decoration: BoxDecoration(
            color: AppTheme.cardSurface(ctx),
            borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
          ),
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // Sticky Header
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 12, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Edit Project',
                            style: TextStyle(
                              fontSize: 19,
                              fontWeight: FontWeight.w800,
                              color: AppTheme.primaryTextColor(ctx),
                            ),
                          ),
                          Text(
                            proj.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 13, color: AppTheme.mutedText(ctx)),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              // Scrollable grouped form
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(20, 18, 20, 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text('BASICS', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.mutedText(ctx), letterSpacing: 0.5)),
                      const SizedBox(height: 10),
                      TextField(
                        controller: titleCtrl,
                        decoration: const InputDecoration(labelText: 'Project Title'),
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        initialValue: status,
                        decoration: const InputDecoration(labelText: 'Project Status'),
                        items: const [
                          DropdownMenuItem(value: 'active', child: Text('Active')),
                          DropdownMenuItem(value: 'upcoming', child: Text('Upcoming')),
                          DropdownMenuItem(value: 'on_hold', child: Text('On Hold')),
                          DropdownMenuItem(value: 'completed', child: Text('Completed (Move to History)')),
                          DropdownMenuItem(value: 'cancelled', child: Text('Cancelled (Move to History)')),
                        ],
                        onChanged: (v) {
                          if (v != null) setLocal(() => status = v);
                        },
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        initialValue: AppTheme.stages.contains(stage) ? stage : 'New',
                        decoration: const InputDecoration(labelText: 'Pipeline Stage'),
                        items: AppTheme.stages
                            .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) setLocal(() => stage = v);
                        },
                      ),
                      const SizedBox(height: 20),
                      Text('BUDGET', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.mutedText(ctx), letterSpacing: 0.5)),
                      const SizedBox(height: 10),
                      TextField(
                        controller: budgetCtrl,
                        keyboardType: TextInputType.number,
                        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                        decoration: const InputDecoration(
                          labelText: 'Budget (₹)',
                          prefixText: '₹ ',
                        ),
                      ),
                      if (proj.previousDealValue != null && proj.previousDealValue! > 0) ...[
                        const SizedBox(height: 6),
                        Text(
                          'Previous: ${formatInr(proj.previousDealValue!)} → Current: ${formatInr(proj.dealValue)}',
                          style: TextStyle(fontSize: 12.5, color: AppTheme.mutedText(ctx)),
                        ),
                      ],
                      const SizedBox(height: 20),
                      Text('PROJECT DETAILS', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.mutedText(ctx), letterSpacing: 0.5)),
                      const SizedBox(height: 10),
                      TextField(
                        controller: summaryCtrl,
                        maxLines: 3,
                        decoration: const InputDecoration(labelText: 'Summary'),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: promiseCtrl,
                        decoration: const InputDecoration(labelText: 'Last Promise / Quote'),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: nextActionCtrl,
                        decoration: const InputDecoration(labelText: 'Next Action'),
                      ),
                      const SizedBox(height: 20),
                      Text('REQUIREMENTS (${reqList.length})', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.mutedText(ctx), letterSpacing: 0.5)),
                      const SizedBox(height: 10),
                      if (reqList.isNotEmpty) ...[
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: reqList
                              .map(
                                (r) => InputChip(
                                  label: Text(r, style: const TextStyle(fontSize: 13)),
                                  onDeleted: () => setLocal(() => reqList.remove(r)),
                                ),
                              )
                              .toList(),
                        ),
                        const SizedBox(height: 12),
                      ],
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: addReqCtrl,
                              decoration: const InputDecoration(
                                labelText: 'Add requirement',
                                isDense: true,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          IconButton.filledTonal(
                            icon: const Icon(Icons.add_rounded),
                            onPressed: () {
                              final t = addReqCtrl.text.trim();
                              if (t.isNotEmpty) {
                                setLocal(() {
                                  reqList.add(t);
                                  addReqCtrl.clear();
                                });
                              }
                            },
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
              const Divider(height: 1),
              // Sticky Bottom Action Bar
              SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 14),
                  child: Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () => Navigator.pop(ctx),
                          style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                          child: const Text('Cancel'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: ElevatedButton(
                          style: ElevatedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                          onPressed: saving
                              ? null
                              : () async {
                                  setLocal(() => saving = true);
                                  try {
                                    final parsedBudget =
                                        double.tryParse(budgetCtrl.text.trim()) ?? proj.dealValue;
                                    await ApiService.instance.updateProject(
                                      proj.id,
                                      {
                                        'title': titleCtrl.text.trim().isEmpty
                                            ? proj.title
                                            : titleCtrl.text.trim(),
                                        'status': status,
                                        'stage': stage,
                                        'deal_value': parsedBudget,
                                        'summary': summaryCtrl.text.trim().isEmpty
                                            ? null
                                            : summaryCtrl.text.trim(),
                                        'last_promise': promiseCtrl.text.trim().isEmpty
                                            ? null
                                            : promiseCtrl.text.trim(),
                                        'next_action': nextActionCtrl.text.trim().isEmpty
                                            ? null
                                            : nextActionCtrl.text.trim(),
                                        'requirements': reqList,
                                      },
                                    );
                                    if (!mounted) return;
                                    if (ctx.mounted) Navigator.pop(ctx);
                                    _snack('Project saved.');
                                    await _load();
                                  } catch (e) {
                                    setLocal(() => saving = false);
                                    if (ctx.mounted) {
                                      ScaffoldMessenger.of(ctx).showSnackBar(
                                        SnackBar(content: Text(friendlyErrorMessage(e))),
                                      );
                                    }
                                  }
                                },
                          child: Text(saving ? 'Saving...' : 'Save Changes'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    titleCtrl.dispose();
    budgetCtrl.dispose();
    summaryCtrl.dispose();
    promiseCtrl.dispose();
    nextActionCtrl.dispose();
    addReqCtrl.dispose();
  }

  Future<void> _showAppendProjectSheet() async {
    if (_lead == null) return;
    final textCtrl = TextEditingController();
    String selectedType = 'requirement';
    bool saving = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Padding(
          padding: EdgeInsets.fromLTRB(
            18,
            18,
            18,
            MediaQuery.of(ctx).viewInsets.bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Add Project Detail',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: AppTheme.primaryTextColor(ctx),
                ),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () {
                  Navigator.pop(ctx);
                  _showEditBudgetDialog();
                },
                icon: const Icon(Icons.currency_rupee_rounded, size: 18),
                label: Text(
                  _lead!.dealValue > 0
                      ? 'Change Budget (${formatInr(_lead!.dealValue)})'
                      : 'Change Budget (Numbers Only)',
                ),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  ChoiceChip(
                    label: const Text('Requirement'),
                    selected: selectedType == 'requirement',
                    onSelected: (_) => setLocal(() => selectedType = 'requirement'),
                  ),
                  ChoiceChip(
                    label: const Text('Summary Note'),
                    selected: selectedType == 'summary',
                    onSelected: (_) => setLocal(() => selectedType = 'summary'),
                  ),
                  ChoiceChip(
                    label: const Text('Promise / Next'),
                    selected: selectedType == 'promise',
                    onSelected: (_) => setLocal(() => selectedType = 'promise'),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              TextField(
                controller: textCtrl,
                maxLines: 3,
                autofocus: true,
                decoration: const InputDecoration(
                  labelText: 'Detail / Note',
                  hintText: 'Enter requirement, note, or next step...',
                ),
              ),
              const SizedBox(height: 14),
              ElevatedButton(
                onPressed: saving
                    ? null
                    : () async {
                        final clean = textCtrl.text.trim();
                        if (clean.isEmpty) {
                          ScaffoldMessenger.of(ctx).showSnackBar(
                            const SnackBar(content: Text('Please enter a detail first.')),
                          );
                          return;
                        }
                        setLocal(() => saving = true);
                        try {
                          final proj = _selectedProject;
                          if (proj != null) {
                            await ApiService.instance.appendToProject(
                              projectId: proj.id,
                              type: selectedType,
                              text: clean,
                            );
                          } else {
                            await ApiService.instance.appendToActiveProject(
                              leadId: _lead!.id,
                              type: selectedType,
                              text: clean,
                            );
                          }
                          if (!mounted) return;
                          if (ctx.mounted) Navigator.pop(ctx);
                          _snack('Project detail appended.');
                          await _load();
                        } catch (e) {
                          setLocal(() => saving = false);
                          if (ctx.mounted) {
                            ScaffoldMessenger.of(ctx).showSnackBar(
                              SnackBar(content: Text(friendlyErrorMessage(e))),
                            );
                          }
                        }
                      },
                child: Text(saving ? 'Saving...' : 'Save & Append'),
              ),
            ],
          ),
        ),
      ),
    );
    textCtrl.dispose();
  }

  Future<void> _showMeetingDialog() async {
    final titleCtrl = TextEditingController(text: 'Follow-up Call');
    final notesCtrl = TextEditingController();
    DateTime selected = DateTime.now().add(const Duration(days: 1));

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Schedule Meeting'),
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
    final title =
        titleCtrl.text.trim().isEmpty ? 'Follow-up' : titleCtrl.text.trim();
    final notes = notesCtrl.text.trim();
    titleCtrl.dispose();
    notesCtrl.dispose();
    if (ok != true || _lead == null) return;
    try {
      final meeting = await ApiService.instance.createMeeting(
        leadId: _lead!.id,
        title: title,
        scheduledAt: selected,
        notes: notes,
        projectId: _selectedProject?.id,
      );
      final note = await MeetingReminderService.instance.scheduleMeetingReminder(
        meetingId: meeting.id,
        leadId: _lead!.id,
        title: title,
        clientName: _lead!.name,
        scheduledAt: selected,
      );
      _snack('Meeting scheduled! $note');
      ApiService.instance.notifyDataChanged();
      setState(() => _selectedTab = 2);
      _load();
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  Future<void> _showEditMeetingDialog(MeetingModel meeting) async {
    final titleCtrl = TextEditingController(text: meeting.title);
    final notesCtrl = TextEditingController(text: meeting.notes ?? '');
    DateTime selected =
        DateTime.tryParse(meeting.scheduledAt)?.toLocal() ??
            DateTime.now().add(const Duration(hours: 1));
    String? inlineError;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Edit Meeting'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: titleCtrl,
                decoration: InputDecoration(
                  labelText: 'Title',
                  errorText: inlineError,
                ),
                onChanged: (_) {
                  if (inlineError != null) setLocal(() => inlineError = null);
                },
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
                    firstDate: DateTime.now().subtract(const Duration(days: 30)),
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
                      time?.hour ?? selected.hour,
                      time?.minute ?? selected.minute,
                    );
                  });
                },
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: () {
                if (titleCtrl.text.trim().isEmpty) {
                  setLocal(() => inlineError = 'Title is required.');
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Save Changes'),
            ),
          ],
        ),
      ),
    );
    final newTitle = titleCtrl.text.trim();
    final newNotes = notesCtrl.text.trim();
    titleCtrl.dispose();
    notesCtrl.dispose();
    if (ok != true || _lead == null) return;
    try {
      await ApiService.instance.updateMeeting(
        meetingId: meeting.id,
        title: newTitle,
        scheduledAt: selected,
        notes: newNotes,
      );
      await MeetingReminderService.instance.cancelMeetingReminder(meeting.id);
      final note = await MeetingReminderService.instance.scheduleMeetingReminder(
        meetingId: meeting.id,
        leadId: _lead!.id,
        title: newTitle,
        clientName: _lead!.name,
        scheduledAt: selected,
      );
      _snack('Meeting updated! $note');
      _load();
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  Future<void> _confirmDeleteMeeting(MeetingModel meeting) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete Scheduled Meeting?'),
        content: Text(
          'Remove "${meeting.title}" and cancel its reminder notification?',
          style: TextStyle(fontSize: 14, color: AppTheme.secondaryText(ctx)),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiService.instance.deleteMeeting(meeting.id);
      await MeetingReminderService.instance.cancelMeetingReminder(meeting.id);
      if (mounted) {
        setState(() {
          _meetings.removeWhere((m) => m.id == meeting.id);
          if (_meetingsTotal > 0) _meetingsTotal -= 1;
        });
        _snack('Meeting deleted & reminder cancelled.');
      }
    } catch (e) {
      _snack(friendlyErrorMessage(e), error: true);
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
      _snack(friendlyErrorMessage(e), error: true);
    }
  }

  Future<void> _retryTranscribeForCall(CallLogModel call) async {
    if (_lead == null || _retryingAudio) return;
    final files = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['mp3', 'm4a', 'wav', 'amr', 'aac', 'ogg', '3gp'],
    );
    if (files.isEmpty || files.first.path == null || !mounted) return;

    setState(() => _retryingAudio = true);
    _snack('Uploading audio & processing...');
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
      _snack('Transcript & summary updated!');
      await _load();
    } catch (e) {
      if (!mounted) return;
      _snack(friendlyErrorMessage(e), error: true);
    } finally {
      if (mounted) setState(() => _retryingAudio = false);
    }
  }

  Widget _overviewTile(
    String label,
    String value, {
    Color? valueColor,
    VoidCallback? onEdit,
  }) {
    final isDark = AppTheme.isDark(context);
    return Expanded(
      child: Container(
        constraints: const BoxConstraints(minHeight: 70),
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
        decoration: BoxDecoration(
          color: AppTheme.subtleTileBg(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AppTheme.cardBorder(context)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.mutedText(context),
                    ),
                  ),
                ),
                if (onEdit != null)
                  InkWell(
                    onTap: onEdit,
                    borderRadius: BorderRadius.circular(8),
                    child: Padding(
                      padding: const EdgeInsets.all(2),
                      child: Icon(
                        Icons.edit_outlined,
                        size: 16,
                        color: AppTheme.softPrimaryText(context),
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w800,
                color: valueColor ??
                    (isDark ? AppTheme.darkTextPrimary : AppTheme.textPrimary),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _tabButton(int index, String label) {
    final active = _selectedTab == index;
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: () => setState(() => _selectedTab = index),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: active ? AppTheme.softPrimaryBg(context) : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: active ? FontWeight.w800 : FontWeight.w600,
              color: active
                  ? AppTheme.softPrimaryText(context)
                  : AppTheme.mutedText(context),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildActiveProjectTab(LeadModel lead) {
    final proj = _selectedProject;
    // STRICT ISOLATION: read ONLY from selectedProject (NEVER fall back to lead.requirements!)
    final reqs = proj?.requirements ?? const <String>[];
    final summary = proj?.summary;
    final promise = proj?.lastPromise;
    final nextAction = proj?.nextAction;
    final dealVal = proj?.dealValue ?? 0;
    final prevVal = proj?.previousDealValue;

    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 220),
      switchInCurve: Curves.easeOutCubic,
      child: Column(
        key: ValueKey(proj?.id ?? 'no_project'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (proj == null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(22),
                child: Column(
                  children: [
                    Text(
                      'No active projects yet.',
                      style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15, color: AppTheme.primaryTextColor(context)),
                    ),
                    const SizedBox(height: 10),
                    ElevatedButton.icon(
                      onPressed: _showNewProjectSheet,
                      icon: const Icon(Icons.add_rounded, size: 19),
                      label: const Text('Create First Project'),
                    ),
                  ],
                ),
              ),
            )
          else ...[
            if (promise != null && promise.isNotEmpty) ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.softWarningBg(context),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.warning.withValues(alpha: 0.45)),
                ),
                child: Row(
                  children: [
                    Icon(Icons.star_rounded, color: AppTheme.softWarningText(context)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'LAST PROMISE / PRICE QUOTED',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: AppTheme.softWarningText(context),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            promise,
                            style: TextStyle(
                              fontSize: 14.5,
                              fontWeight: FontWeight.w700,
                              color: AppTheme.primaryTextColor(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                proj.title,
                                style: TextStyle(
                                  fontWeight: FontWeight.w800,
                                  fontSize: 16,
                                  color: AppTheme.primaryTextColor(context),
                                ),
                              ),
                              Text(
                                '${proj.status.toUpperCase()} • ${proj.stage} • ${formatInr(dealVal)}',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                  color: AppTheme.mutedText(context),
                                ),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          onPressed: _showEditActiveProjectSheet,
                          icon: Icon(Icons.edit_outlined, size: 20, color: AppTheme.softPrimaryText(context)),
                          tooltip: 'Edit Project',
                          visualDensity: VisualDensity.compact,
                        ),
                      ],
                    ),
                    if (prevVal != null && prevVal > 0 && prevVal != dealVal) ...[
                      const SizedBox(height: 8),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                        decoration: BoxDecoration(
                          color: AppTheme.subtleTileBg(context),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: AppTheme.cardBorder(context)),
                        ),
                        child: Wrap(
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 6,
                          children: [
                            Text(
                              'Previous: ${formatInr(prevVal)}',
                              style: TextStyle(
                                fontSize: 12.5,
                                decoration: TextDecoration.lineThrough,
                                color: AppTheme.mutedText(context),
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            Icon(Icons.arrow_forward_rounded, size: 14, color: AppTheme.mutedText(context)),
                            Text(
                              'Updated: ${formatInr(dealVal)}',
                              style: const TextStyle(
                                fontSize: 13.5,
                                color: AppTheme.success,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: _showAppendProjectSheet,
                            icon: const Icon(Icons.add_circle_outline, size: 18),
                            label: const Text('Add Detail', style: TextStyle(fontSize: 13)),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: _showEditActiveProjectSheet,
                            icon: const Icon(Icons.tune_rounded, size: 18),
                            label: const Text('Edit Project', style: TextStyle(fontSize: 13)),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Text(
                      summary != null && summary.isNotEmpty
                          ? summary
                              .split('\n')
                              .where((s) => s.trim().isNotEmpty)
                              .map((s) => '• ${s.trim()}')
                              .join('\n')
                          : 'No summary captured for this project yet.',
                      style: TextStyle(
                        fontSize: 14,
                        height: 1.45,
                        color: AppTheme.primaryTextColor(context),
                      ),
                    ),
                    const SizedBox(height: 14),
                    Text(
                      'Requirements (${reqs.length})',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 13.5,
                        color: AppTheme.secondaryText(context),
                      ),
                    ),
                    const SizedBox(height: 6),
                    if (reqs.isEmpty)
                      Text(
                        'No requirements added for this project yet.',
                        style: TextStyle(fontSize: 13, color: AppTheme.mutedText(context)),
                      )
                    else
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: reqs
                            .map(
                              (r) => Chip(
                                label: Text(
                                  r,
                                  style: TextStyle(
                                    fontSize: 13,
                                    color: AppTheme.softPrimaryText(context),
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                backgroundColor: AppTheme.softPrimaryBg(context),
                                side: BorderSide.none,
                                visualDensity: VisualDensity.compact,
                              ),
                            )
                            .toList(),
                      ),
                    if (nextAction != null && nextAction.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: AppTheme.softPrimaryBg(context),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          'Next Action: $nextAction',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w700,
                            color: AppTheme.softPrimaryText(context),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  bool _isRealPromise(String? raw) {
    final v = (raw ?? '').trim();
    if (v.isEmpty) return false;
    final lower = v.toLowerCase();
    if (lower.contains('no specific promise') ||
        lower.contains('no promise') ||
        lower.contains('no quote') ||
        lower.contains('not mentioned') ||
        lower.contains('only pleasantries')) {
      return false;
    }
    return !RegExp(r'^(none|n\/a|na|nil|-|null)$', caseSensitive: false).hasMatch(v);
  }

  Widget _buildCallCard(CallLogModel c) {
    final cardKey = _callCardKeys.putIfAbsent(c.id, () => GlobalKey());
    final isHighlighted = _activeHighlightCallId == c.id;
    final expanded = _expandedTranscripts.contains(c.id);
    final isThisPlaying = _playingCallId == c.id && _isPlaying;
    final ai = c.aiJson;
    final callReqs = (ai?['requirements'] as List?)
            ?.map((e) => e.toString())
            .where((e) => e.trim().isNotEmpty)
            .toList() ??
        const <String>[];
    final callBullets = (ai?['summary_bullets'] as List?)
            ?.map((e) => e.toString())
            .where((e) => e.trim().isNotEmpty)
            .toList() ??
        const <String>[];
    final rawPromise = ai?['last_promise']?.toString().trim() ?? '';
    final callPromise = _isRealPromise(rawPromise) ? rawPromise : '';
    final callValue = double.tryParse(ai?['deal_value']?.toString() ?? '0') ?? 0;

    final isMissed = c.direction == 'missed' ||
        (c.durationSeconds == 0 && (c.audioUrl == null || c.audioUrl!.isEmpty) && (c.transcript == null || c.transcript!.trim().isEmpty));
    final statusColor = isMissed
        ? AppTheme.danger
        : (c.direction == 'outgoing' ? AppTheme.primary : AppTheme.success);
    final statusIcon = isMissed
        ? Icons.phone_missed_rounded
        : (c.direction == 'outgoing' ? Icons.call_made_rounded : Icons.call_received_rounded);
    final titleText = isMissed
        ? 'Missed Call'
        : '${c.direction == 'outgoing' ? 'Outgoing' : 'Incoming'} Call${c.durationSeconds > 0 ? ' • ${formatDuration(c.durationSeconds)}' : ''}';
    final previewLine = callBullets.isNotEmpty
        ? callBullets.first
        : (c.transcript != null && c.transcript!.trim().isNotEmpty
            ? _cleanClientOnlyTranscript(c.transcript!).split('\n').first
            : (isMissed ? 'Not answered' : 'No transcript recorded yet'));
    final linkedProj = _projects.where((p) => p.id == c.projectId);
    final projLabel = linkedProj.isNotEmpty ? linkedProj.first.title : null;
    final metaParts = <String>[
      formatDateShort(c.createdAt),
      if (c.languageDetected != null && c.languageDetected!.trim().isNotEmpty)
        c.languageDetected!.trim().toUpperCase(),
      if (callValue > 0) formatInr(callValue),
      ?projLabel,
    ];

    return AnimatedBuilder(
      key: cardKey,
      animation: _blinkCtrl,
      builder: (context, child) {
        final pulse = isHighlighted ? _blinkCtrl.value : 0.0;
        final accent =
            AppTheme.isDark(context) ? const Color(0xFF3B82F6) : AppTheme.primary;
        return Container(
          margin: const EdgeInsets.only(bottom: 10),
          decoration: BoxDecoration(
            color: isHighlighted
                ? Color.lerp(
                    AppTheme.cardSurface(context),
                    accent.withValues(alpha: AppTheme.isDark(context) ? 0.24 : 0.14),
                    pulse,
                  )
                : AppTheme.cardSurface(context),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: isHighlighted && pulse > 0.15
                  ? accent
                  : AppTheme.cardBorder(context),
              width: isHighlighted && pulse > 0.15 ? 1.8 : 1.0,
            ),
          ),
          child: child,
        );
      },
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () {
          setState(() {
            if (expanded) {
              _expandedTranscripts.remove(c.id);
            } else {
              _expandedTranscripts.add(c.id);
            }
          });
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: statusColor.withValues(alpha: AppTheme.isDark(context) ? 0.16 : 0.10),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(statusIcon, size: 18, color: statusColor),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                titleText,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 14,
                                  color: AppTheme.primaryTextColor(context),
                                ),
                              ),
                            ),
                            if (isHighlighted) ...[
                              const SizedBox(width: 6),
                              Text(
                                '· New',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  color: AppTheme.softPrimaryText(context),
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          previewLine,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 13,
                            color: AppTheme.secondaryText(context),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          metaParts.join('  ·  '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w500,
                            color: AppTheme.mutedText(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 6),
                  Icon(
                    expanded ? Icons.keyboard_arrow_up_rounded : Icons.chevron_right_rounded,
                    size: 20,
                    color: AppTheme.mutedText(context),
                  ),
                ],
              ),
              AnimatedSize(
                duration: const Duration(milliseconds: 220),
                curve: Curves.easeOutCubic,
                child: !expanded
                    ? const SizedBox.shrink()
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const SizedBox(height: 12),
                          Divider(height: 1, color: AppTheme.cardBorder(context)),
                          const SizedBox(height: 10),
                          if (callPromise.isNotEmpty) ...[
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(Icons.flag_outlined, size: 15, color: AppTheme.warning),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    callPromise,
                                    style: TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w600,
                                      color: AppTheme.primaryTextColor(context),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                          ],
                          if (callBullets.isNotEmpty) ...[
                            Text(
                              callBullets.map((b) => '• $b').join('\n'),
                              style: TextStyle(
                                fontSize: 13.5,
                                height: 1.45,
                                color: AppTheme.secondaryText(context),
                              ),
                            ),
                            const SizedBox(height: 10),
                          ],
                          if (callReqs.isNotEmpty) ...[
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: callReqs
                                  .map(
                                    (r) => Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: AppTheme.subtleTileBg(context),
                                        borderRadius: BorderRadius.circular(6),
                                        border: Border.all(color: AppTheme.cardBorder(context)),
                                      ),
                                      child: Text(
                                        r,
                                        style: TextStyle(
                                          fontSize: 12,
                                          color: AppTheme.secondaryText(context),
                                        ),
                                      ),
                                    ),
                                  )
                                  .toList(),
                            ),
                            const SizedBox(height: 10),
                          ],
                          Row(
                            children: [
                              if (_projects.isNotEmpty)
                                TextButton.icon(
                                  onPressed: () => _showAssignProjectDialog(c),
                                  icon: const Icon(Icons.folder_outlined, size: 16),
                                  label: Text(
                                    projLabel ?? 'Assign project',
                                    style: const TextStyle(fontSize: 12.5),
                                  ),
                                  style: TextButton.styleFrom(
                                    visualDensity: VisualDensity.compact,
                                    padding: const EdgeInsets.symmetric(horizontal: 8),
                                  ),
                                ),
                              if (c.audioUrl != null && c.audioUrl!.isNotEmpty)
                                TextButton.icon(
                                  onPressed: () => _togglePlayAudio(c),
                                  icon: Icon(isThisPlaying ? Icons.pause : Icons.play_arrow, size: 18),
                                  label: Text(
                                    isThisPlaying ? 'Pause' : 'Play',
                                    style: const TextStyle(fontSize: 12.5),
                                  ),
                                  style: TextButton.styleFrom(
                                    visualDensity: VisualDensity.compact,
                                    padding: const EdgeInsets.symmetric(horizontal: 8),
                                  ),
                                ),
                              const Spacer(),
                              if (c.transcript != null && c.transcript!.trim().isNotEmpty)
                                IconButton(
                                  icon: Icon(Icons.copy_rounded, size: 17, color: AppTheme.mutedText(context)),
                                  tooltip: 'Copy transcript',
                                  onPressed: () {
                                    Clipboard.setData(
                                      ClipboardData(text: _cleanClientOnlyTranscript(c.transcript!)),
                                    );
                                    _snack('Transcript copied.');
                                  },
                                ),
                            ],
                          ),
                          if (c.transcript != null && c.transcript!.trim().isNotEmpty)
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(11),
                              decoration: BoxDecoration(
                                color: AppTheme.subtleTileBg(context),
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(color: AppTheme.cardBorder(context)),
                              ),
                              child: SelectableText(
                                _cleanClientOnlyTranscript(c.transcript!),
                                style: TextStyle(
                                  fontSize: 13.5,
                                  height: 1.45,
                                  color: AppTheme.primaryTextColor(context),
                                ),
                              ),
                            )
                          else if (!isMissed)
                            OutlinedButton.icon(
                              onPressed: _retryingAudio ? null : () => _retryTranscribeForCall(c),
                              icon: const Icon(Icons.auto_awesome, size: 16),
                              label: Text(_retryingAudio ? 'Processing...' : 'Attach Audio'),
                            ),
                        ],
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildMeetingCard(MeetingModel m) {
    final accent = m.isOverdue ? AppTheme.danger : AppTheme.primary;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(
        color: AppTheme.cardSurface(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.cardBorder(context)),
      ),
      child: IntrinsicHeight(
        child: Row(
          children: [
            Container(
              width: 4.5,
              decoration: BoxDecoration(
                color: accent,
                borderRadius: const BorderRadius.horizontal(left: Radius.circular(16)),
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: m.isOverdue
                                ? AppTheme.softDangerBg(context)
                                : AppTheme.softPrimaryBg(context),
                            borderRadius: BorderRadius.circular(7),
                          ),
                          child: Text(
                            formatDateShort(m.scheduledAt),
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: m.isOverdue
                                  ? AppTheme.softDangerText(context)
                                  : AppTheme.softPrimaryText(context),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        if (!m.isOverdue)
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.notifications_active_outlined, size: 13, color: AppTheme.mutedText(context)),
                              const SizedBox(width: 3),
                              Text(
                                '5m reminder',
                                style: TextStyle(fontSize: 11.5, color: AppTheme.mutedText(context)),
                              ),
                            ],
                          ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      m.title,
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 15,
                        color: AppTheme.primaryTextColor(context),
                      ),
                    ),
                    if (m.notes != null && m.notes!.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        m.notes!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 13, color: AppTheme.secondaryText(context)),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  icon: Icon(Icons.edit_outlined, color: AppTheme.softPrimaryText(context), size: 20),
                  tooltip: 'Edit meeting',
                  onPressed: () => _showEditMeetingDialog(m),
                ),
                IconButton(
                  icon: Icon(Icons.delete_outline, color: AppTheme.softDangerText(context), size: 20),
                  tooltip: 'Delete meeting',
                  onPressed: () => _confirmDeleteMeeting(m),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHistoryCard(ProjectHistoryItem proj) {
    final open = _expandedPastProjects.contains(proj.id);
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Column(
        children: [
          ListTile(
            leading: Icon(Icons.folder_outlined, color: AppTheme.softPrimaryText(context)),
            title: Text(
              proj.title,
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 14.5,
                color: AppTheme.primaryTextColor(context),
              ),
            ),
            subtitle: Text(
              '${formatDateShort(proj.completedAt)} • ${formatInr(proj.dealValue)}',
              style: TextStyle(fontSize: 12.5, color: AppTheme.mutedText(context)),
            ),
            trailing: Icon(
              open ? Icons.expand_less : Icons.expand_more,
              color: AppTheme.secondaryText(context),
            ),
            onTap: () {
              setState(() {
                if (open) {
                  _expandedPastProjects.remove(proj.id);
                } else {
                  _expandedPastProjects.add(proj.id);
                }
              });
            },
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            child: open
                ? Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (proj.summary.isNotEmpty)
                          Text(
                            proj.summary
                                .split('\n')
                                .where((s) => s.trim().isNotEmpty)
                                .map((s) => '• ${s.trim()}')
                                .join('\n'),
                            style: TextStyle(
                              fontSize: 13.5,
                              height: 1.4,
                              color: AppTheme.secondaryText(context),
                            ),
                          ),
                        if (proj.lastPromise.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Text(
                            '★ ${proj.lastPromise}',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: AppTheme.softWarningText(context),
                            ),
                          ),
                        ],
                        if (proj.requirements.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: proj.requirements
                                .map(
                                  (r) => Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                    decoration: BoxDecoration(
                                      color: AppTheme.subtleTileBg(context),
                                      borderRadius: BorderRadius.circular(7),
                                      border: Border.all(color: AppTheme.cardBorder(context)),
                                    ),
                                    child: Text(
                                      r,
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        color: AppTheme.secondaryText(context),
                                      ),
                                    ),
                                  ),
                                )
                                .toList(),
                          ),
                        ],
                      ],
                    ),
                  )
                : const SizedBox.shrink(),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_error != null || _lead == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Lead Details')),
        body: Center(child: Text(_error ?? 'Lead not found')),
      );
    }
    final lead = _lead!;
    final callsLeft = (_callsTotal - _calls.length).clamp(0, 99999);
    final meetingsLeft = (_meetingsTotal - _meetings.length).clamp(0, 99999);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              lead.name,
              style: TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w700,
                color: AppTheme.primaryTextColor(context),
              ),
            ),
            Text(
              '${lead.leadCode} • ${lead.phone} • $_callsTotal call${_callsTotal == 1 ? '' : 's'}',
              style: TextStyle(
                fontSize: 12.5,
                color: AppTheme.mutedText(context),
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        ),
        actions: [
          PopupMenuButton<String>(
            onSelected: (v) async {
              if (v == 'spam') {
                await _confirmToggleSpam(lead);
              }
            },
            itemBuilder: (_) => [
              PopupMenuItem(
                value: 'spam',
                child: Text(
                  lead.isPersonalOrSpam ? 'Remove from Spam' : 'Mark as Personal / Spam',
                ),
              ),
            ],
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 8),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_collisionWarning != null && _collisionWarning!.isNotEmpty)
                      Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.all(11),
                        decoration: BoxDecoration(
                          color: AppTheme.softDangerBg(context),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: AppTheme.danger.withValues(alpha: 0.45)),
                        ),
                        child: Text(
                          '⚠ Team Collision Alert: $_collisionWarning',
                          style: TextStyle(
                            color: AppTheme.softDangerText(context),
                            fontWeight: FontWeight.w700,
                            fontSize: 13.5,
                          ),
                        ),
                      ),
                    SizedBox(
                      height: 38,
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
                            selectedColor: color.withValues(
                              alpha: AppTheme.isDark(context) ? 0.25 : 0.16,
                            ),
                            side: BorderSide(
                              color: active ? color : AppTheme.cardBorder(context),
                            ),
                            labelStyle: TextStyle(
                              fontSize: 12.5,
                              fontWeight: active ? FontWeight.w800 : FontWeight.w500,
                              color: active ? color : AppTheme.secondaryText(context),
                            ),
                          );
                        },
                      ),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: ElevatedButton.icon(
                            onPressed: _launchWhatsApp,
                            icon: const Icon(Icons.chat_rounded, size: 19),
                            label: const Text('WhatsApp'),
                            style: ElevatedButton.styleFrom(
                              backgroundColor: AppTheme.success,
                              minimumSize: const Size.fromHeight(46),
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: ElevatedButton.icon(
                            onPressed: _launchCall,
                            icon: const Icon(Icons.call_rounded, size: 19),
                            label: const Text('Call'),
                            style: ElevatedButton.styleFrom(
                              minimumSize: const Size.fromHeight(46),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: _showMeetingDialog,
                            icon: const Icon(Icons.event_rounded, size: 18),
                            label: const Text('Meeting'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: _sendQuotationOnWhatsApp,
                            icon: const Icon(Icons.request_quote_rounded, size: 18, color: AppTheme.success),
                            label: const Text('Quotation'),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: AppTheme.cardSurface(context),
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(
                          color: AppTheme.isDark(context)
                              ? const Color(0xFF475569)
                              : const Color(0xFFCBD5E1),
                          width: 1.2,
                        ),
                      ),
                      child: Column(
                        children: [
                          IntrinsicHeight(
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                _overviewTile('STAGE', lead.stage, valueColor: AppTheme.stageColor(lead.stage)),
                                const SizedBox(width: 10),
                                _overviewTile(
                                  'VALUE',
                                  formatInr(lead.dealValue),
                                  valueColor: AppTheme.success,
                                  onEdit: _showEditBudgetDialog,
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 10),
                          IntrinsicHeight(
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                _overviewTile('OWNER', lead.ownerName ?? 'Unassigned'),
                                const SizedBox(width: 10),
                                _overviewTile(
                                  'SENTIMENT',
                                  '${lead.sentiment ?? '—'} • ${lead.urgency ?? '—'}',
                                  valueColor: AppTheme.sentimentColor(lead.sentiment),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    // Horizontal Project Switcher (strict active/upcoming/on_hold + "+ New Project")
                    SizedBox(
                      height: 38,
                      child: ListView(
                        scrollDirection: Axis.horizontal,
                        children: [
                          ..._activeProjects.map((p) {
                            final selected = _selectedProject?.id == p.id;
                            final dotColor = p.status == 'on_hold'
                                ? AppTheme.warning
                                : p.status == 'upcoming'
                                    ? const Color(0xFF0EA5E9)
                                    : AppTheme.success;
                            return Padding(
                              padding: const EdgeInsets.only(right: 8),
                              child: ChoiceChip(
                                avatar: Container(
                                  width: 8,
                                  height: 8,
                                  decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
                                ),
                                label: Text(
                                  p.status == 'upcoming' ? '${p.title} • Pending' : p.title,
                                ),
                                selected: selected,
                                onSelected: (_) => setState(() => _selectedProjectId = p.id),
                                selectedColor: AppTheme.softPrimaryBg(context),
                                labelStyle: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                                  color: selected
                                      ? AppTheme.softPrimaryText(context)
                                      : AppTheme.secondaryText(context),
                                ),
                              ),
                            );
                          }),
                          ActionChip(
                            avatar: const Icon(Icons.add_rounded, size: 17),
                            label: const Text('New Project'),
                            onPressed: _showNewProjectSheet,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    // Clean 4-tab segmented bar
                    Container(
                      padding: const EdgeInsets.all(4),
                      decoration: BoxDecoration(
                        color: AppTheme.cardSurface(context),
                        borderRadius: BorderRadius.circular(13),
                        border: Border.all(color: AppTheme.cardBorder(context)),
                      ),
                      child: Row(
                        children: [
                          _tabButton(0, 'Project'),
                          _tabButton(1, 'Calls ($_callsTotal)'),
                          _tabButton(2, 'Meetings ($_meetingsTotal)'),
                          _tabButton(3, 'History'),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // Active Tab Content (lazy Slivers)
            if (_selectedTab == 0)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
                sliver: SliverToBoxAdapter(child: _buildActiveProjectTab(lead)),
              )
            else if (_selectedTab == 1) ...[
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 4, 14, 8),
                sliver: SliverToBoxAdapter(
                  child: Row(
                    children: [
                      for (final opt in const [
                        ('all', 'All'),
                        ('answered', 'Answered'),
                        ('missed', 'Missed'),
                      ])
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            label: Text(opt.$2),
                            selected: _callFilter == opt.$1,
                            onSelected: (_) => _setCallFilter(opt.$1),
                            selectedColor: AppTheme.softPrimaryBg(context),
                            labelStyle: TextStyle(
                              fontSize: 12.5,
                              fontWeight: _callFilter == opt.$1 ? FontWeight.w800 : FontWeight.w500,
                              color: _callFilter == opt.$1
                                  ? AppTheme.softPrimaryText(context)
                                  : AppTheme.secondaryText(context),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              if (_calls.isEmpty)
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
                  sliver: SliverToBoxAdapter(
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(22),
                        child: Text(
                          'No call history recorded yet.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: AppTheme.mutedText(context), fontSize: 14),
                        ),
                      ),
                    ),
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
                  sliver: SliverList.builder(
                    itemCount: _calls.length,
                    itemBuilder: (_, i) => FadeSlideIn(
                      index: i,
                      child: _buildCallCard(_calls[i]),
                    ),
                  ),
                ),
              if (_callsHasMore)
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 28),
                  sliver: SliverToBoxAdapter(
                    child: OutlinedButton(
                      onPressed: _loadingMoreCalls ? null : _loadMoreCalls,
                      child: _loadingMoreCalls
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Text('Show more ($callsLeft left)'),
                    ),
                  ),
                ),
            ] else if (_selectedTab == 2) ...[
              if (_meetings.isEmpty)
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
                  sliver: SliverToBoxAdapter(
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(22),
                        child: Text(
                          'No meetings scheduled yet.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: AppTheme.mutedText(context), fontSize: 14),
                        ),
                      ),
                    ),
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
                  sliver: SliverList.builder(
                    itemCount: _meetings.length,
                    itemBuilder: (_, i) => FadeSlideIn(
                      index: i,
                      child: _buildMeetingCard(_meetings[i]),
                    ),
                  ),
                ),
              if (_meetingsHasMore)
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 28),
                  sliver: SliverToBoxAdapter(
                    child: OutlinedButton(
                      onPressed: _loadingMoreMeetings ? null : _loadMoreMeetings,
                      child: _loadingMoreMeetings
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Text('Show more ($meetingsLeft left)'),
                    ),
                  ),
                ),
            ] else ...[
              if (_completedProjects.isEmpty && lead.projectHistory.isEmpty)
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
                  sliver: SliverToBoxAdapter(
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(22),
                        child: Text(
                          'No completed or cancelled projects yet.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: AppTheme.mutedText(context), fontSize: 14),
                        ),
                      ),
                    ),
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
                  sliver: SliverList.builder(
                    itemCount: _completedProjects.length + lead.projectHistory.length,
                    itemBuilder: (_, i) {
                      if (i < _completedProjects.length) {
                        final p = _completedProjects[i];
                        return FadeSlideIn(
                          index: i,
                          child: _buildHistoryCard(
                            ProjectHistoryItem(
                              id: p.id,
                              title: '${p.title} (${p.status})',
                              completedAt: p.updatedAt,
                              stage: p.stage,
                              dealValue: p.dealValue,
                              summary: p.summary ?? '',
                              lastPromise: p.lastPromise ?? '',
                              nextAction: p.nextAction ?? '',
                              requirements: p.requirements,
                            ),
                          ),
                        );
                      }
                      final h = lead.projectHistory[i - _completedProjects.length];
                      return FadeSlideIn(
                        index: i,
                        child: _buildHistoryCard(h),
                      );
                    },
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
