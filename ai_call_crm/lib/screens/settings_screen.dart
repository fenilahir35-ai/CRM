import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/telephony_service.dart';
import '../services/theme_service.dart';
import '../theme/app_theme.dart';
import '../utils/error_messages.dart';
import '../utils/smooth_route.dart';
import 'lead_detail_screen.dart';

class SettingsScreen extends StatefulWidget {
  final VoidCallback onLogout;
  const SettingsScreen({super.key, required this.onLogout});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen>
    with WidgetsBindingObserver {
  bool _tracking = false;
  bool _missedWaEnabled = true;
  bool _busyWaEnabled = true;
  bool _missedWaAutoSend = false;
  String _whatsappPackage = 'com.whatsapp';
  String _simFilter = 'all';

  Map<String, dynamic> _perms = {};

  final _waTemplateCtrl = TextEditingController();
  final _busyWaTemplateCtrl = TextEditingController();
  final _uploadPhoneCtrl = TextEditingController();
  bool _uploading = false;

  static const _defaultMissedMsg =
      'Hello, sorry we missed your call. We will get back to you soon. - FireVy Co.';
  static const _defaultBusyMsg =
      'Hello, we are currently busy on another call. We will contact you soon. - FireVy Co.';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _tracking = ApiService.instance.trackingEnabled;
    _simFilter = ApiService.instance.simFilter;
    _loadData();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _waTemplateCtrl.dispose();
    _busyWaTemplateCtrl.dispose();
    _uploadPhoneCtrl.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _loadData();
    }
  }

  Future<void> _loadData() async {
    try {
      final perms = await TelephonyService.instance.getPermissionStatus();
      if (mounted) {
        setState(() {
          _perms = perms;
          if (perms['trackingEnabled'] is bool) {
            _tracking = perms['trackingEnabled'] as bool;
          }
        });
      }
      final settings = await ApiService.instance.getSettings();
      final wa = settings['whatsapp_template'] as Map? ?? {};
      if (mounted) {
        setState(() {
          _waTemplateCtrl.text = wa['message']?.toString().trim().isNotEmpty == true
              ? wa['message'].toString()
              : _defaultMissedMsg;
          _busyWaTemplateCtrl.text = wa['busy_message']?.toString().trim().isNotEmpty == true
              ? wa['busy_message'].toString()
              : _defaultBusyMsg;
          if (wa['enabled'] is bool) _missedWaEnabled = wa['enabled'] as bool;
          if (wa['busy_enabled'] is bool) _busyWaEnabled = wa['busy_enabled'] as bool;
          if (wa['auto_send'] is bool) _missedWaAutoSend = wa['auto_send'] as bool;
          if (wa['whatsapp_package'] is String &&
              wa['whatsapp_package'].toString().isNotEmpty) {
            _whatsappPackage = wa['whatsapp_package'].toString();
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          if (_waTemplateCtrl.text.isEmpty) _waTemplateCtrl.text = _defaultMissedMsg;
          if (_busyWaTemplateCtrl.text.isEmpty) _busyWaTemplateCtrl.text = _defaultBusyMsg;
        });
      }
    }
  }

  void _snack(String msg, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: error ? AppTheme.danger : (AppTheme.isDark(context) ? const Color(0xFF334155) : AppTheme.textPrimary),
      ),
    );
  }

  Future<void> _syncNativeConfig() async {
    await ApiService.instance.setPreferences(
      sim: _simFilter,
      waOverlay: false,
      tracking: _tracking,
    );
    await TelephonyService.instance.saveConfig({
      'baseUrl': ApiService.instance.baseUrl,
      'token': ApiService.instance.token,
      'userName': ApiService.instance.currentUser?.name ?? '',
      'companyName': 'FireVy Co.',
      'simFilter': _simFilter,
      'whatsappOverlayEnabled': false,
      'trackingEnabled': _tracking,
      'missedWaTemplate': _waTemplateCtrl.text.trim().isEmpty
          ? _defaultMissedMsg
          : _waTemplateCtrl.text.trim(),
      'missedWaEnabled': _missedWaEnabled,
      'busyWaTemplate': _busyWaTemplateCtrl.text.trim().isEmpty
          ? _defaultBusyMsg
          : _busyWaTemplateCtrl.text.trim(),
      'busyWaEnabled': _busyWaEnabled,
      'missedWaAutoSend': _missedWaAutoSend,
      'whatsappPackage': _whatsappPackage,
    });
  }

  Future<void> _saveWaSettings() async {
    try {
      await ApiService.instance.updateSettings({
        'whatsapp_template': {
          'message': _waTemplateCtrl.text.trim().isEmpty
              ? _defaultMissedMsg
              : _waTemplateCtrl.text.trim(),
          'busy_message': _busyWaTemplateCtrl.text.trim().isEmpty
              ? _defaultBusyMsg
              : _busyWaTemplateCtrl.text.trim(),
          'company_name': 'FireVy Co.',
          'enabled': _missedWaEnabled,
          'busy_enabled': _busyWaEnabled,
          'auto_send': _missedWaAutoSend,
          'whatsapp_package': _whatsappPackage,
        },
      });
      await _syncNativeConfig();
      _snack('Missed-call & busy WhatsApp settings saved.');
    } catch (_) {
      await _syncNativeConfig();
      _snack('Saved on this device.');
    }
  }

  Future<void> _pickAndUploadAudio() async {
    final files = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['mp3', 'm4a', 'wav', 'amr', 'aac', 'ogg', '3gp'],
    );
    if (files.isEmpty || files.first.path == null) return;
    if (_uploadPhoneCtrl.text.trim().isEmpty) {
      _snack('Enter the client phone number first.', error: true);
      return;
    }

    setState(() => _uploading = true);
    try {
      final res = await ApiService.instance.uploadCallAudio(
        audioFile: File(files.first.path!),
        phone: _uploadPhoneCtrl.text.trim(),
        direction: 'incoming',
        source: 'sim_call',
      );
      if (!mounted) return;
      final leadId = res['lead']?['id']?.toString() ?? '';
      final callId = res['call_log']?['id']?.toString();
      _snack('Recording transcribed & summary ready.');
      if (leadId.isNotEmpty) {
        await Navigator.of(context).push(
          smoothRoute(
            LeadDetailScreen(
              leadId: leadId,
              autoExpandCallId: callId,
              highlightCallId: callId,
            ),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      _snack(friendlyErrorMessage(e), error: true);
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Widget _automationStepRow({
    required IconData icon,
    required String title,
    required String subtitle,
    required bool ok,
    required VoidCallback onTap,
  }) {
    final bg = ok ? AppTheme.softSuccessBg(context) : AppTheme.softWarningBg(context);
    final fg = ok ? AppTheme.softSuccessText(context) : AppTheme.softWarningText(context);
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      leading: CircleAvatar(
        radius: 19,
        backgroundColor: bg,
        child: Icon(icon, color: fg, size: 20),
      ),
      title: Text(title, style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5, color: AppTheme.primaryTextColor(context))),
      subtitle: Text(subtitle, style: TextStyle(fontSize: 12.5, color: AppTheme.mutedText(context))),
      trailing: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Text(
          ok ? 'ON' : 'OFF',
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w800,
            color: fg,
          ),
        ),
      ),
      onTap: onTap,
    );
  }

  Widget _permRow(String title, bool ok, VoidCallback onTap) {
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      leading: Icon(
        ok ? Icons.check_circle_rounded : Icons.warning_amber_rounded,
        color: ok ? AppTheme.success : AppTheme.warning,
        size: 22,
      ),
      title: Text(
        title,
        style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
      ),
      trailing: TextButton(
        onPressed: onTap,
        child: Text(ok ? 'Active' : 'Enable'),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = ApiService.instance.currentUser;
    final phoneOk = _perms['phone'] == true;
    final overlayOk = _perms['overlay'] == true;
    final folderOk = _perms['recordingFolder'] == true;
    final batteryOk = _perms['battery'] == true;
    final accOk = _perms['accessibilityEnabled'] == true;

    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // User Profile Header
          Card(
            child: ListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              leading: CircleAvatar(
                radius: 24,
                backgroundColor: AppTheme.softPrimaryBg(context),
                child: Text(
                  (user?.name ?? 'S').substring(0, 1).toUpperCase(),
                  style: TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 18,
                    color: AppTheme.softPrimaryText(context),
                  ),
                ),
              ),
              title: Text(
                user?.name ?? 'Sales Rep',
                style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16, color: AppTheme.primaryTextColor(context)),
              ),
              subtitle: Text(
                user?.email ?? '',
                style: TextStyle(fontSize: 13.5, color: AppTheme.mutedText(context)),
              ),
            ),
          ),
          // Appearance (Light / Dark / System)
          const SizedBox(height: 18),
          Text(
            'APPEARANCE',
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.mutedText(context),
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: ListenableBuilder(
                listenable: ThemeService.instance,
                builder: (context, _) => SegmentedButton<ThemeMode>(
                  segments: const [
                    ButtonSegment(
                      value: ThemeMode.light,
                      icon: Icon(Icons.light_mode_rounded, size: 18),
                      label: Text('Light'),
                    ),
                    ButtonSegment(
                      value: ThemeMode.dark,
                      icon: Icon(Icons.dark_mode_rounded, size: 18),
                      label: Text('Dark'),
                    ),
                  ],
                  selected: {ThemeService.instance.mode},
                  onSelectionChanged: (s) {
                    ThemeService.instance.setMode(s.first);
                  },
                ),
              ),
            ),
          ),
          const SizedBox(height: 18),

          // 3-Step Automation Setup Guide Card
          Text(
            'AUTOMATION SETUP',
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.mutedText(context),
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(
                children: [
                  _automationStepRow(
                    icon: Icons.phone_in_talk_rounded,
                    title: 'Call & Overlay Access',
                    subtitle: 'Phone, Call Log & Display Over Other Apps',
                    ok: phoneOk && overlayOk,
                    onTap: () async {
                      if (!phoneOk) {
                        await TelephonyService.instance.checkAndRequestPhonePermissions();
                      } else {
                        await TelephonyService.instance.checkAndRequestOverlayPermission();
                      }
                      _loadData();
                    },
                  ),
                  const Divider(height: 1),
                  _automationStepRow(
                    icon: Icons.battery_charging_full_rounded,
                    title: 'Unrestricted Battery',
                    subtitle: 'Keeps call detection active in background',
                    ok: batteryOk,
                    onTap: () async {
                      await TelephonyService.instance.openBatteryOptimizationSettings();
                    },
                  ),
                  const Divider(height: 1),
                  _automationStepRow(
                    icon: Icons.accessibility_new_rounded,
                    title: 'WhatsApp Auto-Send',
                    subtitle: 'Android 13+: Allow Restricted Settings in App Info first',
                    ok: accOk,
                    onTap: () async {
                      await TelephonyService.instance.openAccessibilitySettings();
                    },
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 18),

          // Permissions & Call Tracking
          Text(
            'CALL PERMISSIONS & TRACKING',
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.mutedText(context),
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: Column(
              children: [
                _permRow('Phone & Call Logs', phoneOk, () async {
                  await TelephonyService.instance.checkAndRequestPhonePermissions();
                  _loadData();
                }),
                const Divider(height: 1),
                _permRow('Display Over Other Apps', overlayOk, () async {
                  await TelephonyService.instance.checkAndRequestOverlayPermission();
                  _loadData();
                }),
                const Divider(height: 1),
                _permRow('Dialer Recording Folder', folderOk, () async {
                  await TelephonyService.instance.pickRecordingFolder();
                  _loadData();
                }),
                const Divider(height: 1),
                _permRow('Battery Unrestricted', batteryOk, () async {
                  await TelephonyService.instance.openBatteryOptimizationSettings();
                }),
                const Divider(height: 1),
                SwitchListTile(
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
                  title: const Text(
                    'Auto Call Tracking',
                    style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                  ),
                  subtitle: const Text(
                    'For clearest both-side in-app recording on Android 10+, use speakerphone or keep Dialer Folder Sync enabled as backup.',
                    style: TextStyle(fontSize: 12.5),
                  ),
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
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14),
                  title: const Text(
                    'Multi-SIM Filter',
                    style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                  ),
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
              ],
            ),
          ),
          const SizedBox(height: 18),

          // Missed-Call & Busy WhatsApp Auto-Reply
          Text(
            'MISSED-CALL & BUSY AUTO-REPLY (FIREVY CO.)',
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.mutedText(context),
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _waTemplateCtrl,
                    maxLines: 3,
                    decoration: const InputDecoration(
                      labelText: 'Missed / Cut Call Message',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _busyWaTemplateCtrl,
                    maxLines: 3,
                    decoration: const InputDecoration(
                      labelText: 'Busy (On Another Call) Message',
                    ),
                  ),
                  const SizedBox(height: 8),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text(
                      'Enable Missed-Call Reply',
                      style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                    ),
                    subtitle: Text(
                      'Triggers automatically on every missed or cut call',
                      style: TextStyle(fontSize: 13, color: AppTheme.mutedText(context)),
                    ),
                    value: _missedWaEnabled,
                    onChanged: (v) async {
                      setState(() => _missedWaEnabled = v);
                      await _syncNativeConfig();
                    },
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text(
                      'Enable Busy-Call Reply',
                      style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                    ),
                    subtitle: Text(
                      'Auto-reply to second caller while on a call',
                      style: TextStyle(fontSize: 13, color: AppTheme.mutedText(context)),
                    ),
                    value: _busyWaEnabled,
                    onChanged: (v) async {
                      setState(() => _busyWaEnabled = v);
                      await _syncNativeConfig();
                    },
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Row(
                      children: [
                        const Expanded(
                          child: Text(
                            'Auto-Send (Accessibility)',
                            style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: accOk ? AppTheme.softSuccessBg(context) : AppTheme.softWarningBg(context),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(
                            accOk ? 'ON' : 'OFF',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: accOk ? AppTheme.softSuccessText(context) : AppTheme.softWarningText(context),
                            ),
                          ),
                        ),
                      ],
                    ),
                    value: _missedWaAutoSend,
                    onChanged: (v) async {
                      setState(() => _missedWaAutoSend = v);
                      await _syncNativeConfig();
                    },
                  ),
                  const SizedBox(height: 8),
                  DropdownButtonFormField<String>(
                    initialValue: _whatsappPackage,
                    decoration: const InputDecoration(labelText: 'WhatsApp App'),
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
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: AppTheme.subtleTileBg(context),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppTheme.cardBorder(context)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'How to Enable Accessibility',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          '1. Android 13+ (if grayed out): Phone Settings → Apps → AI Call CRM → ⋮ → Allow restricted settings.\n'
                          '2. Phone Settings → Accessibility → Downloaded apps → AI Call CRM.\n'
                          '3. Switch ON → tap Allow, then return here to confirm the green ON badge.',
                          style: TextStyle(
                            fontSize: 12.5,
                            height: 1.4,
                            color: AppTheme.secondaryText(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  OutlinedButton.icon(
                    onPressed: () => TelephonyService.instance.openAccessibilitySettings(),
                    icon: const Icon(Icons.accessibility_new, size: 18),
                    label: const Text('Open Accessibility Settings'),
                  ),
                  const SizedBox(height: 12),
                  ElevatedButton.icon(
                    onPressed: _saveWaSettings,
                    icon: const Icon(Icons.save_rounded, size: 19),
                    label: const Text('Save Auto-Reply Settings'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 18),

          // Manual Call Audio Upload
          Text(
            'UPLOAD CALL RECORDING',
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.mutedText(context),
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _uploadPhoneCtrl,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'Client Phone Number',
                      hintText: '+91 98XXXXXXXX',
                    ),
                  ),
                  const SizedBox(height: 12),
                  ElevatedButton.icon(
                    onPressed: _uploading ? null : _pickAndUploadAudio,
                    icon: _uploading
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                          )
                        : const Icon(Icons.upload_file_rounded),
                    label: Text(
                      _uploading ? 'Processing Recording...' : 'Select & Upload Audio',
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 20),

          // Sign Out Button
          OutlinedButton.icon(
            onPressed: () async {
              await TelephonyService.instance.stopCallTracking();
              await ApiService.instance.logout();
              widget.onLogout();
            },
            style: OutlinedButton.styleFrom(
              foregroundColor: AppTheme.softDangerText(context),
              side: BorderSide(color: AppTheme.danger.withValues(alpha: 0.55)),
              minimumSize: const Size.fromHeight(50),
            ),
            icon: const Icon(Icons.logout_rounded),
            label: const Text('Sign Out'),
          ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }
}
