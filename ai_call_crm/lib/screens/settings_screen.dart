import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../models/crm_models.dart';
import '../services/api_service.dart';
import '../services/telephony_service.dart';
import 'lead_detail_screen.dart';
import '../theme/app_theme.dart';

class SettingsScreen extends StatefulWidget {
  final VoidCallback onLogout;
  const SettingsScreen({super.key, required this.onLogout});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  bool _tracking = false;
  bool _waOverlay = false;
  bool _missedWaEnabled = true;
  bool _missedWaAutoSend = false;
  String _whatsappPackage = 'com.whatsapp';
  bool _accessibilityEnabled = false;
  String _simFilter = 'all';
  String _recordingFolder = '';

  final _serverCtrl = TextEditingController();
  final _waTemplateCtrl = TextEditingController();
  final _companyCtrl = TextEditingController();
  final _companyPhoneCtrl = TextEditingController();
  final _companyEmailCtrl = TextEditingController();
  final _gstCtrl = TextEditingController();

  // Manual upload
  final _uploadPhoneCtrl = TextEditingController();
  String _sttOverride = '';
  String _llmOverride = '';
  bool _uploading = false;
  String _uploadStatus = '';

  // Native Sync Status & Retry Queue
  Map<String, dynamic> _syncStatus = {};
  bool _retryingQueue = false;

  // Glossary
  List<GlossaryTermModel> _glossary = [];
  final _termCtrl = TextEditingController();
  final _meaningCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _serverCtrl.text = ApiService.instance.baseUrl;
    _tracking = ApiService.instance.trackingEnabled;
    _waOverlay = ApiService.instance.whatsappOverlayEnabled;
    _simFilter = ApiService.instance.simFilter;
    _loadRemoteData();
  }

  @override
  void dispose() {
    _serverCtrl.dispose();
    _waTemplateCtrl.dispose();
    _companyCtrl.dispose();
    _companyPhoneCtrl.dispose();
    _companyEmailCtrl.dispose();
    _gstCtrl.dispose();
    _uploadPhoneCtrl.dispose();
    _termCtrl.dispose();
    _meaningCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadRemoteData() async {
    try {
      final perms = await TelephonyService.instance.getPermissionStatus();
      final sync = await TelephonyService.instance.getSyncStatus();
      if (mounted) {
        setState(() {
          _recordingFolder = perms['recordingFolderUri']?.toString() ?? '';
          if (perms['trackingEnabled'] is bool) {
            _tracking = perms['trackingEnabled'] as bool;
          }
          _accessibilityEnabled = perms['accessibilityEnabled'] == true;
          _syncStatus = sync;
        });
      }
      final settings = await ApiService.instance.getSettings();
      final glossary = await ApiService.instance.getGlossary();
      final wa = settings['whatsapp_template'] as Map? ?? {};
      final brand = settings['company_branding'] as Map? ?? {};
      if (mounted) {
        setState(() {
          _waTemplateCtrl.text = wa['message']?.toString() ??
              'Hi! Sorry I missed your call. I\'ll call you back shortly. You can reply here.';
          if (wa['enabled'] is bool) _missedWaEnabled = wa['enabled'] as bool;
          if (wa['auto_send'] is bool) _missedWaAutoSend = wa['auto_send'] as bool;
          if (wa['whatsapp_package'] is String && wa['whatsapp_package'].toString().isNotEmpty) {
            _whatsappPackage = wa['whatsapp_package'].toString();
          }
          _companyCtrl.text = brand['company_name']?.toString() ?? 'FireVy Solutions';
          _companyPhoneCtrl.text = brand['phone']?.toString() ?? '';
          _companyEmailCtrl.text = brand['email']?.toString() ?? '';
          _gstCtrl.text = brand['gst']?.toString() ?? '';
          _glossary = glossary;
        });
      }
    } catch (_) {}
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

  Future<void> _syncNativeConfig() async {
    await ApiService.instance.setPreferences(
      sim: _simFilter,
      waOverlay: _waOverlay,
      tracking: _tracking,
    );
    await TelephonyService.instance.saveConfig({
      'baseUrl': ApiService.instance.baseUrl,
      'token': ApiService.instance.token,
      'userName': ApiService.instance.currentUser?.name ?? '',
      'simFilter': _simFilter,
      'whatsappOverlayEnabled': _waOverlay,
      'trackingEnabled': _tracking,
      'missedWaTemplate': _waTemplateCtrl.text.trim(),
      'missedWaEnabled': _missedWaEnabled,
      'missedWaAutoSend': _missedWaAutoSend,
      'whatsappPackage': _whatsappPackage,
      'companyName': _companyCtrl.text.trim(),
    });
  }

  Future<void> _pickAndUploadAudio() async {
    final files = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['mp3', 'm4a', 'wav', 'amr', 'aac', 'ogg', '3gp'],
    );
    if (files.isEmpty || files.first.path == null) return;
    if (_uploadPhoneCtrl.text.trim().isEmpty) {
      _snack('Enter a phone number first', error: true);
      return;
    }

    setState(() {
      _uploading = true;
      _uploadStatus = 'Uploading audio & converting speech to text...';
    });
    try {
      final res = await ApiService.instance.uploadCallAudio(
        audioFile: File(files.first.path!),
        phone: _uploadPhoneCtrl.text.trim(),
        direction: 'incoming',
        source: 'sim_call',
        sttProvider: _sttOverride.isEmpty ? null : _sttOverride,
        llmProvider: _llmOverride.isEmpty ? null : _llmOverride,
      );
      if (!mounted) return;
      final leadId = res['lead']?['id']?.toString() ?? '';
      final callId = res['call_log']?['id']?.toString();
      final warning = res['warning']?.toString();
      setState(() => _uploadStatus = '');
      _snack(
        warning != null && warning.isNotEmpty
            ? 'Transcript saved! Note: $warning'
            : 'Audio transcribed & AI summary saved!',
      );
      if (leadId.isNotEmpty) {
        await Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => LeadDetailScreen(
              leadId: leadId,
              autoExpandCallId: callId,
            ),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _uploadStatus = '');
      _snack(e.toString().replaceFirst('Exception: ', ''), error: true);
    } finally {
      if (mounted) {
        setState(() {
          _uploading = false;
          _uploadStatus = '';
        });
      }
    }
  }

  Future<void> _saveServerSettings() async {
    try {
      await ApiService.instance.setBaseUrl(_serverCtrl.text);
      await ApiService.instance.updateSettings({
        'whatsapp_template': {
          'message': _waTemplateCtrl.text.trim(),
          'enabled': _missedWaEnabled,
          'auto_send': _missedWaAutoSend,
          'whatsapp_package': _whatsappPackage,
        },
        'company_branding': {
          'company_name': _companyCtrl.text.trim(),
          'phone': _companyPhoneCtrl.text.trim(),
          'email': _companyEmailCtrl.text.trim(),
          'gst': _gstCtrl.text.trim(),
          'terms': 'Quotation valid for 15 days. 50% advance to confirm order.',
        },
      });
      await _syncNativeConfig();
      _snack('Settings saved!');
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), error: true);
    }
  }

  Future<void> _addGlossary() async {
    if (_termCtrl.text.trim().isEmpty || _meaningCtrl.text.trim().isEmpty) return;
    try {
      final term = await ApiService.instance.addGlossaryTerm(
        _termCtrl.text.trim(),
        _meaningCtrl.text.trim(),
      );
      setState(() {
        _glossary.add(term);
        _termCtrl.clear();
        _meaningCtrl.clear();
      });
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ApiService.instance.currentUser;
    return Scaffold(
      appBar: AppBar(title: const Text('Settings & Tools')),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          // User Profile card
          Card(
            child: ListTile(
              leading: CircleAvatar(
                backgroundColor: AppTheme.primarySoft,
                child: Text(
                  (user?.name ?? 'U').substring(0, 1).toUpperCase(),
                  style: const TextStyle(fontWeight: FontWeight.w800, color: AppTheme.primary),
                ),
              ),
              title: Text(user?.name ?? 'Staff', style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text('${user?.email ?? ''} • ${user?.role ?? ''}'),
              trailing: TextButton(
                onPressed: () async {
                  await TelephonyService.instance.stopCallTracking();
                  await ApiService.instance.logout();
                  widget.onLogout();
                },
                child: const Text('Logout', style: TextStyle(color: AppTheme.danger)),
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Call Tracking & Overlay
          const Text(
            'CALL TRACKING & OVERLAY',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          Card(
            child: Column(
              children: [
                SwitchListTile(
                  title: const Text('Auto Call Tracking', style: TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: const Text('Show floating CRM card on incoming SIM calls'),
                  value: _tracking,
                  onChanged: (v) async {
                    setState(() => _tracking = v);
                    await _syncNativeConfig();
                    if (v) {
                      await TelephonyService.instance.startCallTracking();
                    } else {
                      await TelephonyService.instance.stopCallTracking();
                    }
                  },
                ),
                const Divider(height: 1),
                ListTile(
                  title: const Text('Multi-SIM Filter', style: TextStyle(fontWeight: FontWeight.w600)),
                  trailing: DropdownButton<String>(
                    value: _simFilter,
                    underline: const SizedBox(),
                    items: const [
                      DropdownMenuItem(value: 'all', child: Text('All SIMs')),
                      DropdownMenuItem(value: 'sim1', child: Text('SIM 1')),
                      DropdownMenuItem(value: 'sim2', child: Text('SIM 2')),
                    ],
                    onChanged: (v) async {
                      if (v == null) return;
                      setState(() => _simFilter = v);
                      await _syncNativeConfig();
                    },
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  title: const Text('WhatsApp Call Overlay', style: TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: const Text('Optional • VoIP audio recording is OS-restricted'),
                  value: _waOverlay,
                  onChanged: (v) async {
                    setState(() => _waOverlay = v);
                    await _syncNativeConfig();
                    if (v) {
                      await TelephonyService.instance.openNotificationListenerSettings();
                    }
                  },
                ),
                const Divider(height: 1),
                ListTile(
                  title: const Text('Dialer Recording Folder', style: TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text(
                    _recordingFolder.isEmpty ? 'Not selected yet' : _recordingFolder,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 11.5),
                  ),
                  trailing: OutlinedButton(
                    onPressed: () async {
                      final uri = await TelephonyService.instance.pickRecordingFolder();
                      if (uri != null) setState(() => _recordingFolder = uri);
                    },
                    child: const Text('Pick'),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // Sync Status & Pending / Failed Uploads
          const Text(
            'SYNC STATUS & PENDING / FAILED UPLOADS',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Status: ${_syncStatus['lastStatus'] ?? 'Idle'}',
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                        ),
                      ),
                      TextButton.icon(
                        onPressed: () async {
                          await TelephonyService.instance.scanMissedRecordingsNow();
                          _snack('Scanning recording folder...');
                          await Future.delayed(const Duration(seconds: 2));
                          await _loadRemoteData();
                        },
                        icon: const Icon(Icons.radar, size: 17),
                        label: const Text('Scan Now'),
                      ),
                      IconButton(
                        icon: const Icon(Icons.refresh, size: 20),
                        tooltip: 'Refresh sync status',
                        onPressed: _loadRemoteData,
                      ),
                    ],
                  ),
                  Text(
                    'Last Call: ${(_syncStatus['lastCall']?.toString().isNotEmpty == true) ? _syncStatus['lastCall'] : 'None yet'}',
                    style: const TextStyle(fontSize: 12, color: AppTheme.textSecondary),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'Last Folder: ${(_syncStatus['lastFolder']?.toString().isNotEmpty == true) ? _syncStatus['lastFolder'] : 'Not scanned yet'}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12, color: AppTheme.textSecondary),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'Audio Files Found: ${_syncStatus['filesFound'] ?? 0}',
                    style: const TextStyle(fontSize: 12, color: AppTheme.textSecondary),
                  ),
                  if ((_syncStatus['lastError']?.toString() ?? '').isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: AppTheme.dangerSoft,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        _syncStatus['lastError'].toString(),
                        style: const TextStyle(fontSize: 11.5, color: AppTheme.danger),
                      ),
                    ),
                  ],
                  if ((_syncStatus['pendingCount'] as int? ?? 0) > 0) ...[
                    const SizedBox(height: 10),
                    Text(
                      'Pending / Failed Queue (${_syncStatus['pendingCount']})',
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                    ),
                    const SizedBox(height: 4),
                    ...((_syncStatus['pendingUploads'] as List? ?? []).map((item) {
                      final m = Map<String, dynamic>.from(item as Map);
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text(
                          '• ${m['name']} (${m['phone']}) — ${m['error'] ?? 'Waiting retry'}',
                          style: const TextStyle(fontSize: 11.5, color: AppTheme.textSecondary),
                        ),
                      );
                    })),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: ElevatedButton.icon(
                            onPressed: _retryingQueue
                                ? null
                                : () async {
                                    setState(() => _retryingQueue = true);
                                    await TelephonyService.instance.retryPendingUploads();
                                    _snack('Retry job queued!');
                                    await Future.delayed(const Duration(seconds: 2));
                                    await _loadRemoteData();
                                    if (mounted) setState(() => _retryingQueue = false);
                                  },
                            icon: const Icon(Icons.replay, size: 17),
                            label: const Text('Retry Uploads'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: () async {
                            await TelephonyService.instance.clearPendingUploads();
                            await _loadRemoteData();
                          },
                          child: const Text('Clear'),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Manual Audio Upload
          const Text(
            'MANUAL CALL AUDIO UPLOAD',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _uploadPhoneCtrl,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'Lead Phone Number',
                      hintText: '+9198XXXXXXXX',
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          initialValue: _sttOverride,
                          decoration: const InputDecoration(labelText: 'STT Provider', isDense: true),
                          items: const [
                            DropdownMenuItem(value: '', child: Text('Default')),
                            DropdownMenuItem(value: 'groq', child: Text('Groq')),
                            DropdownMenuItem(value: 'deepgram', child: Text('Deepgram')),
                            DropdownMenuItem(value: 'assemblyai', child: Text('AssemblyAI')),
                          ],
                          onChanged: (v) => setState(() => _sttOverride = v ?? ''),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          initialValue: _llmOverride,
                          decoration: const InputDecoration(labelText: 'LLM Provider', isDense: true),
                          items: const [
                            DropdownMenuItem(value: '', child: Text('Default')),
                            DropdownMenuItem(value: 'gemini', child: Text('Gemini')),
                            DropdownMenuItem(value: 'groq', child: Text('Groq')),
                          ],
                          onChanged: (v) => setState(() => _llmOverride = v ?? ''),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  ElevatedButton.icon(
                    onPressed: _uploading ? null : _pickAndUploadAudio,
                    icon: _uploading
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                          )
                        : const Icon(Icons.upload_file),
                    label: Text(
                      _uploading
                          ? 'Processing Audio & AI...'
                          : 'Pick Audio (.mp3 / .m4a / .wav)',
                    ),
                  ),
                  if (_uploadStatus.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(
                      _uploadStatus,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: AppTheme.primary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Business Glossary
          const Text(
            'HINGLISH / GUJLISH BUSINESS GLOSSARY',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _termCtrl,
                          decoration: const InputDecoration(labelText: 'Term', isDense: true),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        flex: 2,
                        child: TextField(
                          controller: _meaningCtrl,
                          decoration: const InputDecoration(labelText: 'Meaning', isDense: true),
                        ),
                      ),
                      const SizedBox(width: 6),
                      IconButton.filled(
                        onPressed: _addGlossary,
                        icon: const Icon(Icons.add),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  if (_glossary.isEmpty)
                    const Text(
                      'No glossary terms yet. Add product names or local slang for sharper AI transcription.',
                      style: TextStyle(fontSize: 12, color: AppTheme.textMuted),
                    )
                  else
                    ..._glossary.map(
                      (g) => ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(g.term, style: const TextStyle(fontWeight: FontWeight.w700)),
                        subtitle: Text(g.meaning),
                        trailing: IconButton(
                          icon: const Icon(Icons.delete_outline, color: AppTheme.danger, size: 20),
                          onPressed: () async {
                            await ApiService.instance.deleteGlossaryTerm(g.id);
                            setState(() => _glossary.removeWhere((x) => x.id == g.id));
                          },
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Server URL, WA template & Branding
          const Text(
            'BACKEND, WHATSAPP TEMPLATE & QUOTE BRANDING',
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _serverCtrl,
                    decoration: const InputDecoration(labelText: 'Backend Server URL', isDense: true),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _waTemplateCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(
                      labelText: 'Missed-Call WhatsApp Template',
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    title: const Text('Missed-Call WhatsApp Reply', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                    subtitle: const Text('Mode A (Default): instant notification with Send WhatsApp button (10m cooldown)'),
                    value: _missedWaEnabled,
                    onChanged: (v) async {
                      setState(() => _missedWaEnabled = v);
                      await _syncNativeConfig();
                    },
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    title: Row(
                      children: [
                        const Expanded(
                          child: Text(
                            'Auto-Send via Accessibility (Optional)',
                            style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: _accessibilityEnabled ? AppTheme.successSoft : AppTheme.warningSoft,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            _accessibilityEnabled ? 'ON' : 'OFF',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              color: _accessibilityEnabled ? AppTheme.success : AppTheme.warning,
                            ),
                          ),
                        ),
                      ],
                    ),
                    subtitle: Text(
                      _accessibilityEnabled
                          ? 'Mode B active: auto-opens WhatsApp & taps Send once on missed calls'
                          : 'Mode B: enable Accessibility Service for hands-free sending',
                    ),
                    value: _missedWaAutoSend,
                    onChanged: (v) async {
                      setState(() => _missedWaAutoSend = v);
                      await _syncNativeConfig();
                    },
                  ),
                  const SizedBox(height: 6),
                  DropdownButtonFormField<String>(
                    initialValue: _whatsappPackage,
                    decoration: const InputDecoration(
                      labelText: 'WhatsApp App',
                      isDense: true,
                    ),
                    items: const [
                      DropdownMenuItem(value: 'com.whatsapp', child: Text('WhatsApp')),
                      DropdownMenuItem(value: 'com.whatsapp.w4b', child: Text('WhatsApp Business')),
                    ],
                    onChanged: (v) async {
                      if (v == null) return;
                      setState(() => _whatsappPackage = v);
                      await _syncNativeConfig();
                    },
                  ),
                  if (_missedWaAutoSend && !_accessibilityEnabled) ...[
                    const SizedBox(height: 8),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          await TelephonyService.instance.openAccessibilitySettings();
                        },
                        icon: const Icon(Icons.accessibility_new, size: 17),
                        label: const Text('Open Accessibility Settings'),
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  TextField(
                    controller: _companyCtrl,
                    decoration: const InputDecoration(labelText: 'Company Name (PDF Quotes)', isDense: true),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _companyPhoneCtrl,
                    decoration: const InputDecoration(labelText: 'Company Phone', isDense: true),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _companyEmailCtrl,
                    decoration: const InputDecoration(labelText: 'Company Email', isDense: true),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _gstCtrl,
                    decoration: const InputDecoration(labelText: 'GSTIN (optional)', isDense: true),
                  ),
                  const SizedBox(height: 12),
                  ElevatedButton.icon(
                    onPressed: _saveServerSettings,
                    icon: const Icon(Icons.save),
                    label: const Text('Save Settings'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }
}
