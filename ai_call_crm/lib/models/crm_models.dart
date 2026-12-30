import 'package:intl/intl.dart';

String formatInr(num amount) {
  final fmt = NumberFormat.currency(
    locale: 'en_IN',
    symbol: '₹',
    decimalDigits: 0,
  );
  return fmt.format(amount);
}

String formatDateShort(String? iso) {
  if (iso == null || iso.isEmpty) return '—';
  final dt = DateTime.tryParse(iso)?.toLocal();
  if (dt == null) return iso;
  return DateFormat('d MMM, h:mm a').format(dt);
}

String formatDuration(int seconds) {
  if (seconds <= 0) return '0s';
  final m = seconds ~/ 60;
  final s = seconds % 60;
  if (m == 0) return '${s}s';
  return '${m}m ${s}s';
}

class UserModel {
  final String id;
  final String name;
  final String email;
  final String role;

  UserModel({
    required this.id,
    required this.name,
    required this.email,
    required this.role,
  });

  factory UserModel.fromJson(Map<String, dynamic> j) => UserModel(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        email: j['email']?.toString() ?? '',
        role: j['role']?.toString() ?? 'Sales',
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'email': email,
        'role': role,
      };
}

class LeadProjectModel {
  final String id;
  final String leadId;
  final String title;
  final String status; // upcoming | active | on_hold | completed | cancelled
  final String stage;
  final double dealValue;
  final double? previousDealValue;
  final String? summary;
  final List<String> requirements;
  final String? lastPromise;
  final String? nextAction;
  final String updatedAt;

  LeadProjectModel({
    required this.id,
    required this.leadId,
    required this.title,
    required this.status,
    required this.stage,
    required this.dealValue,
    this.previousDealValue,
    this.summary,
    this.requirements = const [],
    this.lastPromise,
    this.nextAction,
    this.updatedAt = '',
  });

  bool get isActiveGroup =>
      status == 'active' || status == 'upcoming' || status == 'on_hold';

  factory LeadProjectModel.fromJson(Map<String, dynamic> j) {
    // STRICT ISOLATION: never falls back to parent lead.requirements
    final rawReqs = j['requirements'];
    final reqs = rawReqs is List
        ? rawReqs
            .map((e) => e.toString().trim())
            .where((e) => e.isNotEmpty)
            .toList()
        : const <String>[];
    return LeadProjectModel(
      id: j['id']?.toString() ?? '',
      leadId: j['lead_id']?.toString() ?? '',
      title: j['title']?.toString() ?? 'Project',
      status: j['status']?.toString() ?? 'active',
      stage: j['stage']?.toString() ?? 'New',
      dealValue: double.tryParse(j['deal_value']?.toString() ?? '0') ?? 0,
      previousDealValue: j['previous_deal_value'] != null
          ? double.tryParse(j['previous_deal_value'].toString())
          : null,
      summary: j['summary']?.toString(),
      requirements: reqs,
      lastPromise: j['last_promise']?.toString(),
      nextAction: j['next_action']?.toString(),
      updatedAt: j['updated_at']?.toString() ?? '',
    );
  }
}

class ProjectHistoryItem {
  final String id;
  final String title;
  final String completedAt;
  final String stage;
  final double dealValue;
  final String summary;
  final String lastPromise;
  final String nextAction;
  final List<String> requirements;
  final List<String> painPoints;
  final String? archivedBy;

  ProjectHistoryItem({
    required this.id,
    required this.title,
    required this.completedAt,
    required this.stage,
    required this.dealValue,
    required this.summary,
    required this.lastPromise,
    required this.nextAction,
    this.requirements = const [],
    this.painPoints = const [],
    this.archivedBy,
  });

  factory ProjectHistoryItem.fromJson(Map<String, dynamic> j) {
    List<String> toList(dynamic v) =>
        v is List ? v.map((e) => e.toString()).toList() : const [];
    return ProjectHistoryItem(
      id: j['id']?.toString() ?? '',
      title: j['title']?.toString() ?? 'Archived Project',
      completedAt: j['completed_at']?.toString() ?? '',
      stage: j['stage']?.toString() ?? 'Won',
      dealValue: double.tryParse(j['deal_value']?.toString() ?? '0') ?? 0,
      summary: j['summary']?.toString() ?? '',
      lastPromise: j['last_promise']?.toString() ?? '',
      nextAction: j['next_action']?.toString() ?? '',
      requirements: toList(j['requirements']),
      painPoints: toList(j['pain_points']),
      archivedBy: j['archived_by']?.toString(),
    );
  }
}

class LeadModel {
  final String id;
  final String leadCode;
  final String phone;
  final String name;
  final String stage;
  final double dealValue;
  final double? previousDealValue;
  final String? ownerId;
  final String? ownerName;
  final String? currentProjectTitle;
  final List<ProjectHistoryItem> projectHistory;
  final String? lastSummary;
  final String? lastPromise;
  final String? sentiment;
  final String? urgency;
  final List<String> requirements;
  final List<String> painPoints;
  final String? nextAction;
  final bool isPersonalOrSpam;
  final String? lastCalledBy;
  final String? lastTalkedAt;
  final String? lastDirection;
  final int callCount;
  final int overdueMeetings;

  LeadModel({
    required this.id,
    required this.leadCode,
    required this.phone,
    required this.name,
    required this.stage,
    required this.dealValue,
    this.previousDealValue,
    this.ownerId,
    this.ownerName,
    this.currentProjectTitle,
    this.projectHistory = const [],
    this.lastSummary,
    this.lastPromise,
    this.sentiment,
    this.urgency,
    this.requirements = const [],
    this.painPoints = const [],
    this.nextAction,
    this.isPersonalOrSpam = false,
    this.lastCalledBy,
    this.lastTalkedAt,
    this.lastDirection,
    this.callCount = 0,
    this.overdueMeetings = 0,
  });

  factory LeadModel.fromJson(Map<String, dynamic> j) {
    List<String> toList(dynamic v) {
      if (v is List) return v.map((e) => e.toString()).toList();
      return const [];
    }

    final rawHistory = j['project_history'];
    final history = rawHistory is List
        ? rawHistory
            .whereType<Map>()
            .map((e) => ProjectHistoryItem.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : const <ProjectHistoryItem>[];

    return LeadModel(
      id: j['id']?.toString() ?? '',
      leadCode: j['lead_code']?.toString() ?? 'LD-0000',
      phone: j['phone']?.toString() ?? '',
      name: j['name']?.toString() ?? 'Unknown Caller',
      stage: j['stage']?.toString() ?? 'New',
      dealValue: double.tryParse(j['deal_value']?.toString() ?? '0') ?? 0,
      previousDealValue: j['previous_deal_value'] != null
          ? double.tryParse(j['previous_deal_value'].toString())
          : null,
      ownerId: j['owner_id']?.toString(),
      ownerName: j['owner_name']?.toString(),
      currentProjectTitle: j['current_project_title']?.toString(),
      projectHistory: history,
      lastSummary: j['last_summary']?.toString(),
      lastPromise: j['last_promise']?.toString(),
      sentiment: j['sentiment']?.toString(),
      urgency: j['urgency']?.toString(),
      requirements: toList(j['requirements']),
      painPoints: toList(j['pain_points']),
      nextAction: j['next_action']?.toString(),
      isPersonalOrSpam: j['is_personal_or_spam'] == true,
      lastCalledBy: j['last_called_by']?.toString(),
      lastTalkedAt: j['last_talked_at']?.toString(),
      lastDirection: j['last_direction']?.toString(),
      callCount: int.tryParse(j['call_count']?.toString() ?? '0') ?? 0,
      overdueMeetings:
          int.tryParse(j['overdue_meetings']?.toString() ?? '0') ?? 0,
    );
  }

  String get initials {
    final parts =
        name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first.substring(0, parts.first.length >= 2 ? 2 : 1).toUpperCase();
    return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
  }
}

class CallLogModel {
  final String id;
  final String leadId;
  final String? projectId;
  final String source;
  final String direction;
  final int durationSeconds;
  final String? audioUrl;
  final String? playbackUrl;
  final String? languageDetected;
  final String? sttProvider;
  final String? llmProvider;
  final String? transcript;
  final String? staffName;
  final Map<String, dynamic>? aiJson;
  final String createdAt;

  CallLogModel({
    required this.id,
    required this.leadId,
    this.projectId,
    required this.source,
    required this.direction,
    required this.durationSeconds,
    this.audioUrl,
    this.playbackUrl,
    this.languageDetected,
    this.sttProvider,
    this.llmProvider,
    this.transcript,
    this.staffName,
    this.aiJson,
    required this.createdAt,
  });

  factory CallLogModel.fromJson(Map<String, dynamic> j) => CallLogModel(
        id: j['id']?.toString() ?? '',
        leadId: j['lead_id']?.toString() ?? '',
        projectId: j['project_id']?.toString(),
        source: j['source']?.toString() ?? 'sim_call',
        direction: j['direction']?.toString() ?? 'incoming',
        durationSeconds:
            int.tryParse(j['duration_seconds']?.toString() ?? '0') ?? 0,
        audioUrl: j['audio_url']?.toString(),
        playbackUrl: j['playback_url']?.toString(),
        languageDetected: j['language_detected']?.toString(),
        sttProvider: j['stt_provider']?.toString(),
        llmProvider: j['llm_provider']?.toString(),
        transcript: j['transcript']?.toString(),
        staffName: j['staff_name']?.toString(),
        aiJson: j['ai_json'] is Map<String, dynamic>
            ? j['ai_json'] as Map<String, dynamic>
            : null,
        createdAt: j['created_at']?.toString() ?? '',
      );
}

class MeetingModel {
  final String id;
  final String leadId;
  final String title;
  final String scheduledAt;
  final String? notes;
  final String? creatorName;

  MeetingModel({
    required this.id,
    required this.leadId,
    required this.title,
    required this.scheduledAt,
    this.notes,
    this.creatorName,
  });

  factory MeetingModel.fromJson(Map<String, dynamic> j) => MeetingModel(
        id: j['id']?.toString() ?? '',
        leadId: j['lead_id']?.toString() ?? '',
        title: j['title']?.toString() ?? 'Follow-up',
        scheduledAt: j['scheduled_at']?.toString() ?? '',
        notes: j['notes']?.toString(),
        creatorName: j['creator_name']?.toString(),
      );

  bool get isOverdue {
    final dt = DateTime.tryParse(scheduledAt);
    return dt != null && dt.isBefore(DateTime.now());
  }
}

class GlossaryTermModel {
  final String id;
  final String term;
  final String meaning;

  GlossaryTermModel({
    required this.id,
    required this.term,
    required this.meaning,
  });

  factory GlossaryTermModel.fromJson(Map<String, dynamic> j) =>
      GlossaryTermModel(
        id: j['id']?.toString() ?? '',
        term: j['term']?.toString() ?? '',
        meaning: j['meaning']?.toString() ?? '',
      );
}

class DashboardStats {
  final int totalLeads;
  final double pipelineValue;
  final int callsToday;
  final int missedCalls;
  final int followupsOverdue;
  final List<Map<String, dynamic>> staffStats;

  DashboardStats({
    required this.totalLeads,
    required this.pipelineValue,
    required this.callsToday,
    required this.missedCalls,
    required this.followupsOverdue,
    this.staffStats = const [],
  });

  factory DashboardStats.fromJson(Map<String, dynamic> j) => DashboardStats(
        totalLeads: int.tryParse(j['total_leads']?.toString() ?? '0') ?? 0,
        pipelineValue:
            double.tryParse(j['pipeline_value']?.toString() ?? '0') ?? 0,
        callsToday: int.tryParse(j['calls_today']?.toString() ?? '0') ?? 0,
        missedCalls: int.tryParse(j['missed_calls']?.toString() ?? '0') ?? 0,
        followupsOverdue:
            int.tryParse(j['followups_overdue']?.toString() ?? '0') ?? 0,
        staffStats: (j['staff_stats'] as List?)
                ?.map((e) => Map<String, dynamic>.from(e as Map))
                .toList() ??
            const [],
      );
}
