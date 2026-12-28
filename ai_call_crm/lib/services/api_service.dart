import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../models/crm_models.dart';

class ApiService {
  ApiService._();
  static final ApiService instance = ApiService._();

  static const _kBaseUrl = 'crm_base_url';
  static const _kToken = 'crm_jwt_token';
  static const _kUser = 'crm_user_json';
  static const _kSimFilter = 'crm_sim_filter';
  static const _kWhatsappOverlay = 'crm_wa_overlay';
  static const _kTracking = 'crm_tracking_enabled';
  static const _kCachedLeads = 'crm_cached_leads_json';
  static const _kCachedStats = 'crm_cached_stats_json';

  static const String defaultBaseUrl = 'http://192.168.1.33:5000';

  String baseUrl = defaultBaseUrl;
  String? token;
  UserModel? currentUser;
  String simFilter = 'all';
  bool whatsappOverlayEnabled = false;
  bool trackingEnabled = false;

  String normalizeBaseUrl(String raw) {
    var cleaned = raw.trim().replaceAll(RegExp(r'/+$'), '');
    cleaned = cleaned.replaceAll(RegExp(r'/api$'), '');
    cleaned = cleaned.replaceAll(RegExp(r'/+$'), '');
    return cleaned.isEmpty ? defaultBaseUrl : cleaned;
  }

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_kBaseUrl);
    if (saved == null || saved.trim().isEmpty || saved.contains('10.0.2.2')) {
      baseUrl = defaultBaseUrl;
    } else {
      baseUrl = normalizeBaseUrl(saved);
    }
    token = prefs.getString(_kToken);
    simFilter = prefs.getString(_kSimFilter) ?? 'all';
    whatsappOverlayEnabled = prefs.getBool(_kWhatsappOverlay) ?? false;
    trackingEnabled = prefs.getBool(_kTracking) ?? false;
    final userRaw = prefs.getString(_kUser);
    if (userRaw != null && userRaw.isNotEmpty) {
      try {
        currentUser = UserModel.fromJson(
          jsonDecode(userRaw) as Map<String, dynamic>,
        );
      } catch (_) {}
    }
  }

  Future<void> setBaseUrl(String url) async {
    baseUrl = normalizeBaseUrl(url);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kBaseUrl, baseUrl);
  }

  Future<void> setPreferences({
    String? sim,
    bool? waOverlay,
    bool? tracking,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    if (sim != null) {
      simFilter = sim;
      await prefs.setString(_kSimFilter, sim);
    }
    if (waOverlay != null) {
      whatsappOverlayEnabled = waOverlay;
      await prefs.setBool(_kWhatsappOverlay, waOverlay);
    }
    if (tracking != null) {
      trackingEnabled = tracking;
      await prefs.setBool(_kTracking, tracking);
    }
  }

  Future<void> saveSession(String jwt, UserModel user) async {
    token = jwt;
    currentUser = user;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kToken, jwt);
    await prefs.setString(_kUser, jsonEncode(user.toJson()));
  }

  Future<void> logout() async {
    token = null;
    currentUser = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kToken);
    await prefs.remove(_kUser);
  }

  Map<String, String> _headers({bool jsonBody = true}) {
    final h = <String, String>{'Accept': 'application/json'};
    if (jsonBody) h['Content-Type'] = 'application/json';
    if (token != null && token!.isNotEmpty) {
      h['Authorization'] = 'Bearer $token';
    }
    return h;
  }

  dynamic _decodeResponse(http.Response res) {
    Map<String, dynamic> data;
    try {
      data = jsonDecode(res.body) as Map<String, dynamic>;
    } catch (_) {
      throw Exception('HTTP ${res.statusCode}: Unexpected server response');
    }
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return data;
    }
    throw Exception(data['error']?.toString() ?? 'HTTP ${res.statusCode}');
  }

  Future<Map<String, dynamic>> checkHealth() async {
    final res = await http
        .get(Uri.parse('$baseUrl/api/health'), headers: _headers(jsonBody: false))
        .timeout(const Duration(seconds: 8));
    try {
      return jsonDecode(res.body) as Map<String, dynamic>;
    } catch (_) {
      throw Exception('Invalid response from $baseUrl/api/health');
    }
  }

  Future<UserModel> login(String email, String password) async {
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/auth/login'),
          headers: _headers(),
          body: jsonEncode({'email': email, 'password': password}),
        )
        .timeout(const Duration(seconds: 15));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    final user = UserModel.fromJson(data['user'] as Map<String, dynamic>);
    await saveSession(data['token'].toString(), user);
    return user;
  }

  Future<UserModel> register({
    required String name,
    required String email,
    required String password,
    required String role,
  }) async {
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/auth/register'),
          headers: _headers(),
          body: jsonEncode({
            'name': name,
            'email': email,
            'password': password,
            'role': role,
          }),
        )
        .timeout(const Duration(seconds: 15));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    final user = UserModel.fromJson(data['user'] as Map<String, dynamic>);
    await saveSession(data['token'].toString(), user);
    return user;
  }

  Future<DashboardStats?> getCachedStats() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_kCachedStats);
      if (raw == null || raw.isEmpty) return null;
      return DashboardStats.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  Future<List<LeadModel>> getCachedLeads() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_kCachedLeads);
      if (raw == null || raw.isEmpty) return const [];
      final list = jsonDecode(raw) as List;
      return list
          .whereType<Map>()
          .map((e) => LeadModel.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  Future<DashboardStats> getDashboardStats() async {
    final res = await http
        .get(Uri.parse('$baseUrl/api/dashboard/stats'), headers: _headers(jsonBody: false))
        .timeout(const Duration(seconds: 15));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kCachedStats, jsonEncode(data));
    } catch (_) {}
    return DashboardStats.fromJson(data);
  }

  Future<List<LeadModel>> getLeads({
    String? stage,
    String? search,
    bool includeHidden = false,
  }) async {
    final params = <String, String>{};
    if (stage != null && stage != 'All') params['stage'] = stage;
    if (search != null && search.trim().isNotEmpty) {
      params['search'] = search.trim();
    }
    if (includeHidden) params['includeHidden'] = 'true';

    final uri =
        Uri.parse('$baseUrl/api/leads').replace(queryParameters: params.isEmpty ? null : params);
    final res = await http
        .get(uri, headers: _headers(jsonBody: false))
        .timeout(const Duration(seconds: 15));
    if (res.statusCode < 200 || res.statusCode >= 300) {
      String errMsg = 'HTTP ${res.statusCode}';
      try {
        final d = jsonDecode(res.body);
        if (d is Map && d['error'] != null) errMsg = d['error'].toString();
      } catch (_) {}
      throw Exception(errMsg);
    }
    final decoded = jsonDecode(res.body);
    final List rawList;
    if (decoded is List) {
      rawList = decoded;
    } else if (decoded is Map && decoded['leads'] is List) {
      rawList = decoded['leads'] as List;
    } else if (decoded is Map && decoded['data'] is List) {
      rawList = decoded['data'] as List;
    } else {
      rawList = const [];
    }
    if ((stage == null || stage == 'All') && (search == null || search.trim().isEmpty)) {
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(_kCachedLeads, jsonEncode(rawList));
      } catch (_) {}
    }
    return rawList
        .whereType<Map>()
        .map((e) => LeadModel.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<Map<String, dynamic>> getLeadDetail(String leadId) async {
    final res = await http
        .get(Uri.parse('$baseUrl/api/leads/$leadId'), headers: _headers(jsonBody: false))
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return {
      'lead': LeadModel.fromJson(data['lead'] as Map<String, dynamic>),
      'call_logs': (data['call_logs'] as List? ?? [])
          .map((e) => CallLogModel.fromJson(e as Map<String, dynamic>))
          .toList(),
      'meetings': (data['meetings'] as List? ?? [])
          .map((e) => MeetingModel.fromJson(e as Map<String, dynamic>))
          .toList(),
      'collision_warning': data['collision_warning']?.toString(),
    };
  }

  Future<LeadModel> createLead({
    required String phone,
    String? name,
    String? stage,
    double? dealValue,
  }) async {
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/leads'),
          headers: _headers(),
          body: jsonEncode({
            'phone': phone,
            'name': name ?? 'Unknown Caller',
            'stage': stage ?? 'New',
            'deal_value': dealValue ?? 0,
          }),
        )
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return LeadModel.fromJson(data['lead'] as Map<String, dynamic>);
  }

  Future<LeadModel> updateLead(String leadId, Map<String, dynamic> fields) async {
    final res = await http
        .patch(
          Uri.parse('$baseUrl/api/leads/$leadId'),
          headers: _headers(),
          body: jsonEncode(fields),
        )
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return LeadModel.fromJson(data['lead'] as Map<String, dynamic>);
  }

  Future<MeetingModel> createMeeting({
    required String leadId,
    required String title,
    required DateTime scheduledAt,
    String? notes,
  }) async {
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/leads/$leadId/meetings'),
          headers: _headers(),
          body: jsonEncode({
            'title': title,
            'scheduled_at': scheduledAt.toUtc().toIso8601String(),
            'notes': notes,
          }),
        )
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return MeetingModel.fromJson(data['meeting'] as Map<String, dynamic>);
  }

  Future<Map<String, dynamic>> testTranscript({
    required String phone,
    required String transcript,
    String source = 'whatsapp_text',
    String? llmProvider,
  }) async {
    final body = <String, dynamic>{
      'phone': phone,
      'transcript': transcript,
      'source': source,
    };
    if (llmProvider != null && llmProvider.isNotEmpty) {
      body['llm_provider'] = llmProvider;
    }
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/calls/test-transcript'),
          headers: _headers(),
          body: jsonEncode(body),
        )
        .timeout(const Duration(seconds: 60));
    return _decodeResponse(res) as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> uploadCallAudio({
    required File audioFile,
    required String phone,
    String direction = 'incoming',
    int durationSeconds = 0,
    String source = 'sim_call',
    String? callLogId,
    String? sttProvider,
    String? llmProvider,
  }) async {
    final req = http.MultipartRequest(
      'POST',
      Uri.parse('$baseUrl/api/calls/upload'),
    );
    if (token != null && token!.isNotEmpty) {
      req.headers['Authorization'] = 'Bearer $token';
    }
    req.fields['phone'] = phone;
    req.fields['direction'] = direction;
    req.fields['duration_seconds'] = durationSeconds.toString();
    req.fields['source'] = source;
    if (callLogId != null && callLogId.isNotEmpty) {
      req.fields['call_log_id'] = callLogId;
    }
    if (sttProvider != null && sttProvider.isNotEmpty) {
      req.fields['stt_provider'] = sttProvider;
    }
    if (llmProvider != null && llmProvider.isNotEmpty) {
      req.fields['llm_provider'] = llmProvider;
    }
    req.files.add(await http.MultipartFile.fromPath('audio', audioFile.path));
    final streamed = await req.send().timeout(const Duration(seconds: 90));
    final res = await http.Response.fromStream(streamed);
    return _decodeResponse(res) as Map<String, dynamic>;
  }

  Future<String> getFreshAudioUrl(String callLogId) async {
    final res = await http
        .get(
          Uri.parse('$baseUrl/api/calls/$callLogId/audio-url'),
          headers: _headers(jsonBody: false),
        )
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return data['url']?.toString() ?? '';
  }

  Future<List<GlossaryTermModel>> getGlossary() async {
    final res = await http
        .get(Uri.parse('$baseUrl/api/glossary'), headers: _headers(jsonBody: false))
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return (data['terms'] as List? ?? [])
        .map((e) => GlossaryTermModel.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<GlossaryTermModel> addGlossaryTerm(String term, String meaning) async {
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/glossary'),
          headers: _headers(),
          body: jsonEncode({'term': term, 'meaning': meaning}),
        )
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return GlossaryTermModel.fromJson(data['term'] as Map<String, dynamic>);
  }

  Future<void> deleteGlossaryTerm(String id) async {
    final res = await http
        .delete(
          Uri.parse('$baseUrl/api/glossary/$id'),
          headers: _headers(jsonBody: false),
        )
        .timeout(const Duration(seconds: 12));
    _decodeResponse(res);
  }

  Future<Map<String, dynamic>> getSettings() async {
    final res = await http
        .get(Uri.parse('$baseUrl/api/settings'), headers: _headers(jsonBody: false))
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return Map<String, dynamic>.from(data['settings'] as Map? ?? {});
  }

  Future<Map<String, dynamic>> updateSettings(Map<String, dynamic> payload) async {
    final res = await http
        .put(
          Uri.parse('$baseUrl/api/settings'),
          headers: _headers(),
          body: jsonEncode(payload),
        )
        .timeout(const Duration(seconds: 12));
    final data = _decodeResponse(res) as Map<String, dynamic>;
    return Map<String, dynamic>.from(data['settings'] as Map? ?? {});
  }
}
