import 'package:flutter/material.dart';
import '../services/telephony_service.dart';
import '../theme/app_theme.dart';

class PermissionsSetupScreen extends StatefulWidget {
  const PermissionsSetupScreen({super.key});

  @override
  State<PermissionsSetupScreen> createState() => _PermissionsSetupScreenState();
}

class _PermissionsSetupScreenState extends State<PermissionsSetupScreen>
    with WidgetsBindingObserver {
  Map<String, dynamic> _perms = {};
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refresh();
    }
  }

  Future<void> _refresh() async {
    try {
      final status = await TelephonyService.instance.getPermissionStatus();
      if (mounted) {
        setState(() {
          _perms = status;
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Widget _permTile({
    required String title,
    required String subtitle,
    required bool granted,
    required VoidCallback onTap,
    bool optional = false,
  }) {
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      leading: CircleAvatar(
        radius: 18,
        backgroundColor: granted
            ? AppTheme.successSoft
            : (optional ? AppTheme.background : AppTheme.warningSoft),
        child: Icon(
          granted ? Icons.check_circle : Icons.warning_amber_rounded,
          color: granted
              ? AppTheme.success
              : (optional ? AppTheme.textMuted : AppTheme.warning),
          size: 20,
        ),
      ),
      title: Row(
        children: [
          Flexible(
            child: Text(
              title,
              style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
            ),
          ),
          if (optional) ...[
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(
                color: AppTheme.background,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: AppTheme.border),
              ),
              child: const Text(
                'Optional',
                style: TextStyle(fontSize: 10, color: AppTheme.textMuted),
              ),
            ),
          ],
        ],
      ),
      subtitle: Text(
        subtitle,
        style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
      ),
      trailing: TextButton(
        onPressed: onTap,
        child: Text(granted ? 'Active' : 'Enable'),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final phoneOk = _perms['phone'] == true;
    final overlayOk = _perms['overlay'] == true;
    final folderOk = _perms['recordingFolder'] == true;
    final folderUri = _perms['recordingFolderUri']?.toString() ?? '';
    final batteryOk = _perms['battery'] == true;
    final waOk = _perms['notificationListener'] == true;
    final readyCount =
        [phoneOk, overlayOk, folderOk, batteryOk].where((x) => x).length;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Permissions & Setup'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: _refresh,
            tooltip: 'Refresh permission status',
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: readyCount == 4 ? AppTheme.successSoft : AppTheme.primarySoft,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                color: readyCount == 4
                    ? const Color(0xFF86EFAC)
                    : const Color(0xFFBFDBFE),
              ),
            ),
            child: Row(
              children: [
                Icon(
                  readyCount == 4 ? Icons.verified : Icons.tune,
                  color: readyCount == 4 ? AppTheme.success : AppTheme.primary,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        readyCount == 4
                            ? 'Ready for Live Calls ($readyCount/4)'
                            : 'Setup Progress: $readyCount/4 Required Permissions',
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 13.5,
                          color: AppTheme.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        readyCount == 4
                            ? 'Incoming call overlay & recording sync are ready.'
                            : 'Enable all 4 required permissions below for automatic caller ID and AI call summaries.',
                        style: const TextStyle(
                          fontSize: 12,
                          color: AppTheme.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          const Text(
            'LIVE PERMISSION STATUS',
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.textMuted,
              letterSpacing: 0.6,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: _loading
                ? const Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(child: CircularProgressIndicator()),
                  )
                : Column(
                    children: [
                      _permTile(
                        title: 'Phone & Call Logs',
                        subtitle:
                            'Detect incoming/outgoing SIM calls and caller phone numbers',
                        granted: phoneOk,
                        onTap: () async {
                          await TelephonyService.instance
                              .checkAndRequestPhonePermissions();
                          _refresh();
                        },
                      ),
                      const Divider(height: 1),
                      _permTile(
                        title: 'Display Over Other Apps',
                        subtitle:
                            'Show the floating Caller ID & CRM summary card when ringing',
                        granted: overlayOk,
                        onTap: () async {
                          await TelephonyService.instance
                              .checkAndRequestOverlayPermission();
                          _refresh();
                        },
                      ),
                      const Divider(height: 1),
                      _permTile(
                        title: 'Recording Folder Access (SAF)',
                        subtitle: folderOk
                            ? 'Linked: $folderUri'
                            : 'Select the folder where your Phone Dialer saves call recordings',
                        granted: folderOk,
                        onTap: () async {
                          await TelephonyService.instance.pickRecordingFolder();
                          _refresh();
                        },
                      ),
                      const Divider(height: 1),
                      _permTile(
                        title: 'Battery Optimization Unrestricted',
                        subtitle:
                            'Prevents Android from pausing background call detection & sync',
                        granted: batteryOk,
                        onTap: () async {
                          await TelephonyService.instance
                              .openBatteryOptimizationSettings();
                        },
                      ),
                      const Divider(height: 1),
                      _permTile(
                        title: 'WhatsApp Call Notifications',
                        subtitle:
                            'Show CRM overlay for incoming WhatsApp calls (VoIP audio is OS-restricted)',
                        granted: waOk,
                        optional: true,
                        onTap: () async {
                          await TelephonyService.instance
                              .openNotificationListenerSettings();
                        },
                      ),
                    ],
                  ),
          ),
          const SizedBox(height: 16),
          const Text(
            'AUTO CALL RECORDING SETUP (ANDROID 10–15+)',
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: AppTheme.textMuted,
              letterSpacing: 0.6,
            ),
          ),
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: const [
                  Text(
                    'Android blocks third-party apps from recording cellular call audio directly. Use your built-in dialer recorder with automatic sync:',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: AppTheme.textSecondary,
                      height: 1.4,
                    ),
                  ),
                  SizedBox(height: 10),
                  Text(
                    '1. Open your Phone / Dialer app → Settings → Call Recording → turn ON Auto Call Recording.',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                  SizedBox(height: 6),
                  Text(
                    '2. Tap "Enable" on Recording Folder Access above and pick the exact folder where your dialer saves files (common folders: Recordings/Call, Music/Recordings/Call Recordings, MIUI/sound_recorder/call_rec, or CallRecordings).',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                  SizedBox(height: 6),
                  Text(
                    '3. Go to Settings → enable Auto Call Tracking. After every answered call, the app waits 8s, finds the newest recording recursively, uploads it, and updates the lead automatically.',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
