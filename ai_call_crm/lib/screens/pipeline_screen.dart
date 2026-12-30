import 'package:flutter/material.dart';
import '../models/crm_models.dart';
import '../services/api_service.dart';
import '../services/meeting_reminder_service.dart';
import '../theme/app_theme.dart';
import '../utils/error_messages.dart';
import '../utils/smooth_route.dart';
import 'lead_detail_screen.dart';

class PipelineScreen extends StatefulWidget {
  const PipelineScreen({super.key});

  @override
  State<PipelineScreen> createState() => PipelineScreenState();
}

class PipelineScreenState extends State<PipelineScreen>
    with WidgetsBindingObserver {
  DashboardStats? _stats;
  List<LeadModel> _leads = [];
  bool _loading = true;
  String? _error;
  String _selectedStage = 'All';
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    ApiService.instance.dataVersion.addListener(_onExternalDataChange);
    _hydrateFromCacheThenRefresh();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      MeetingReminderService.instance.requestPermissionIfNeeded();
    });
  }

  void _onExternalDataChange() {
    if (mounted) refreshAll();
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
    ApiService.instance.dataVersion.removeListener(_onExternalDataChange);
    WidgetsBinding.instance.removeObserver(this);
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      refreshAll();
    }
  }

  Future<void> refreshAll() async {
    if (mounted) {
      setState(() => _error = null);
    }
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
          _error = friendlyErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  Color _cardBorderColor(BuildContext context) =>
      AppTheme.isDark(context)
          ? const Color(0xFF475569)
          : const Color(0xFFCBD5E1);

  Widget _kpiTile(String label, String value, IconData icon) {
    final isDark = AppTheme.isDark(context);
    final accent = isDark ? const Color(0xFF60A5FA) : AppTheme.primary;
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTheme.cardSurface(context),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: _cardBorderColor(context), width: 1.25),
          boxShadow: isDark
              ? null
              : const [
                  BoxShadow(
                    color: Color(0x0D0F172A),
                    blurRadius: 10,
                    offset: Offset(0, 3),
                  ),
                ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(7),
                  decoration: BoxDecoration(
                    color: accent.withValues(alpha: isDark ? 0.18 : 0.10),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(icon, size: 18, color: accent),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    label,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: AppTheme.mutedText(context),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 21,
                fontWeight: FontWeight.w800,
                color: isDark ? AppTheme.darkTextPrimary : AppTheme.textPrimary,
                letterSpacing: -0.4,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _leadCard(LeadModel lead) {
    final isDark = AppTheme.isDark(context);
    final sColor = AppTheme.sentimentColor(lead.sentiment);
    final stColor = AppTheme.stageColor(lead.stage);
    return Container(
      key: ValueKey(lead.id),
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: AppTheme.cardSurface(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: _cardBorderColor(context), width: 1.3),
        boxShadow: isDark
            ? null
            : const [
                BoxShadow(
                  color: Color(0x0A0F172A),
                  blurRadius: 10,
                  offset: Offset(0, 3),
                ),
              ],
      ),
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: () async {
            await Navigator.of(context).push(
              smoothRoute(LeadDetailScreen(leadId: lead.id)),
            );
            refreshAll();
          },
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    CircleAvatar(
                      radius: 21,
                      backgroundColor: AppTheme.softPrimaryBg(context),
                      child: Text(
                        lead.initials,
                        style: TextStyle(
                          color: isDark ? const Color(0xFF93C5FD) : AppTheme.primaryDark,
                          fontWeight: FontWeight.w800,
                          fontSize: 14,
                        ),
                      ),
                    ),
                    const SizedBox(width: 11),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  lead.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 16,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                lead.leadCode,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: AppTheme.mutedText(context),
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                          Text(
                            lead.phone,
                            style: TextStyle(
                              fontSize: 13,
                              color: AppTheme.secondaryText(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Text(
                      formatInr(lead.dealValue),
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 15.5,
                        color: AppTheme.success,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                      decoration: BoxDecoration(
                        color: stColor.withValues(alpha: isDark ? 0.22 : 0.12),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        lead.stage,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          color: stColor,
                        ),
                      ),
                    ),
                    if (lead.sentiment != null)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                        decoration: BoxDecoration(
                          color: sColor.withValues(alpha: isDark ? 0.22 : 0.12),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          '● ${lead.sentiment}',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: sColor,
                          ),
                        ),
                      ),
                    if (lead.ownerName != null && lead.ownerName!.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppTheme.subtleTileBg(context),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: AppTheme.cardBorder(context)),
                        ),
                        child: Text(
                          lead.ownerName!,
                          style: TextStyle(
                            fontSize: 12.5,
                            color: AppTheme.secondaryText(context),
                          ),
                        ),
                      ),
                    if (lead.projectHistory.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppTheme.softPrimaryBg(context),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          '${lead.projectHistory.length + 1} projects',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: AppTheme.softPrimaryText(context),
                          ),
                        ),
                      ),
                    if (lead.callCount > 0 || (lead.lastTalkedAt != null && lead.lastTalkedAt!.isNotEmpty))
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppTheme.subtleTileBg(context),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: AppTheme.cardBorder(context)),
                        ),
                        child: Text(
                          '${lead.lastDirection == 'missed' ? 'Missed' : lead.lastDirection == 'outgoing' ? 'Out' : 'In'} • ${lead.callCount} call${lead.callCount == 1 ? '' : 's'} • ${formatDateShort(lead.lastTalkedAt)}',
                          style: TextStyle(
                            fontSize: 12,
                            color: AppTheme.mutedText(context),
                          ),
                        ),
                      ),
                  ],
                ),
                if (lead.lastPromise != null && lead.lastPromise!.isNotEmpty) ...[
                  const SizedBox(height: 9),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                    decoration: BoxDecoration(
                      color: AppTheme.softWarningBg(context),
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Text(
                      '★ ${lead.lastPromise!}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: isDark ? const Color(0xFFFDE68A) : const Color(0xFF854D0E),
                      ),
                    ),
                  ),
                ] else if (lead.lastSummary != null && lead.lastSummary!.isNotEmpty) ...[
                  const SizedBox(height: 9),
                  Text(
                    lead.lastSummary!.split('\n').first,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 13.5,
                      color: AppTheme.secondaryText(context),
                    ),
                  ),
                ],
              ],
            ),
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
                hintText: '+91 98XXXXXXXX',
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
    final name = nameCtrl.text.trim();
    final phone = phoneCtrl.text.trim();
    final val = double.tryParse(valueCtrl.text.trim()) ?? 0;
    nameCtrl.dispose();
    phoneCtrl.dispose();
    valueCtrl.dispose();

    if (ok != true || phone.isEmpty) return;
    try {
      await ApiService.instance.createLead(
        phone: phone,
        name: name.isEmpty ? 'Unknown Caller' : name,
        dealValue: val,
      );
      refreshAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(friendlyErrorMessage(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final stages = ['All', ...AppTheme.stages, 'Personal / Spam'];
    final isDark = AppTheme.isDark(context);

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
            icon: const Icon(Icons.sync_rounded),
            tooltip: 'Refresh',
            onPressed: refreshAll,
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: refreshAll,
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Uniform 2x2 Metric Grid (exact same background & style)
                    IntrinsicHeight(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _kpiTile('Total Leads', '${_stats?.totalLeads ?? 0}', Icons.people_outline_rounded),
                          const SizedBox(width: 12),
                          _kpiTile('Pipeline Value', formatInr(_stats?.pipelineValue ?? 0), Icons.currency_rupee_rounded),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    IntrinsicHeight(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _kpiTile('Calls Today', '${_stats?.callsToday ?? 0}', Icons.call_outlined),
                          const SizedBox(width: 12),
                          _kpiTile('Overdue', '${_stats?.followupsOverdue ?? 0}', Icons.schedule_rounded),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: _searchCtrl,
                      decoration: InputDecoration(
                        hintText: 'Search name, phone, or LD-0001...',
                        prefixIcon: const Icon(Icons.search_rounded),
                        suffixIcon: _searchCtrl.text.isNotEmpty
                            ? IconButton(
                                icon: const Icon(Icons.clear_rounded),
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
                      height: 40,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: stages.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 8),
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
                            selectedColor: AppTheme.softPrimaryBg(context),
                            labelStyle: TextStyle(
                              fontSize: 13,
                              fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                              color: selected
                                  ? (isDark ? const Color(0xFF93C5FD) : AppTheme.primaryDark)
                                  : AppTheme.secondaryText(context),
                            ),
                            side: BorderSide(
                              color: selected ? AppTheme.primary : _cardBorderColor(context),
                            ),
                          );
                        },
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.softDangerBg(context),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppTheme.danger.withValues(alpha: 0.35)),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                _error!,
                                style: const TextStyle(color: AppTheme.danger, fontSize: 13.5),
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
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
                sliver: SliverToBoxAdapter(
                  child: Container(
                    padding: const EdgeInsets.all(28),
                    decoration: BoxDecoration(
                      color: AppTheme.cardSurface(context),
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: _cardBorderColor(context), width: 1.3),
                    ),
                    child: Column(
                      children: [
                        Icon(Icons.inbox_outlined, size: 42, color: AppTheme.mutedText(context)),
                        const SizedBox(height: 10),
                        const Text(
                          'No leads found',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'Registered clients and incoming call activity will appear here.',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 13.5, color: AppTheme.mutedText(context)),
                        ),
                      ],
                    ),
                  ),
                ),
              )
            else
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 28),
                sliver: SliverList.builder(
                  itemCount: _leads.length,
                  itemBuilder: (_, index) => FadeSlideIn(
                    index: index,
                    child: _leadCard(_leads[index]),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
