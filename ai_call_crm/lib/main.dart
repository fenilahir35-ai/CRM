import 'dart:ui';
import 'package:flutter/material.dart';
import 'screens/lead_detail_screen.dart';
import 'screens/login_screen.dart';
import 'screens/pipeline_screen.dart';
import 'screens/settings_screen.dart';
import 'screens/permissions_setup_screen.dart';
import 'services/api_service.dart';
import 'services/telephony_service.dart';
import 'theme/app_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Never crash the app on uncaught framework/platform errors
  FlutterError.onError = (details) {
    FlutterError.presentError(details);
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    debugPrint('Uncaught platform error: $error');
    return true;
  };

  try {
    await ApiService.instance.init();
  } catch (e) {
    debugPrint('ApiService init failed (continuing with defaults): $e');
  }

  runApp(const AiCallCrmApp());
}

class AiCallCrmApp extends StatelessWidget {
  const AiCallCrmApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'AI Call CRM',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      home: const _RootGate(),
    );
  }
}

class _RootGate extends StatefulWidget {
  const _RootGate();

  @override
  State<_RootGate> createState() => _RootGateState();
}

class _RootGateState extends State<_RootGate> {
  bool get _isLoggedIn =>
      ApiService.instance.token != null && ApiService.instance.token!.isNotEmpty;

  @override
  Widget build(BuildContext context) {
    if (!_isLoggedIn) {
      return LoginScreen(
        onAuthenticated: () => setState(() {}),
      );
    }
    return HomeShell(
      onLogout: () => setState(() {}),
    );
  }
}

class HomeShell extends StatefulWidget {
  final VoidCallback onLogout;
  const HomeShell({super.key, required this.onLogout});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> with WidgetsBindingObserver {
  int _index = 0;
  final _pipelineKey = GlobalKey<PipelineScreenState>();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _syncConfigAndHooks();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      if (ApiService.instance.trackingEnabled) {
        TelephonyService.instance.scanMissedRecordingsNow().catchError((_) {});
      }
      _pipelineKey.currentState?.refreshAll();
    }
  }

  Future<void> _syncConfigAndHooks() async {
    try {
      TelephonyService.instance.setHandler(
        onSharedText: (text) => _handleSharedWhatsAppText(text),
        onOpenLead: (leadId, openMeeting) => _openLead(leadId, openMeeting),
      );
    } catch (e) {
      debugPrint('Failed to register telephony handler: $e');
    }

    try {
      await TelephonyService.instance.saveConfig({
        'baseUrl': ApiService.instance.baseUrl,
        'token': ApiService.instance.token,
        'userName': ApiService.instance.currentUser?.name ?? '',
        'simFilter': ApiService.instance.simFilter,
        'whatsappOverlayEnabled': ApiService.instance.whatsappOverlayEnabled,
        'trackingEnabled': ApiService.instance.trackingEnabled,
      });
    } catch (e) {
      debugPrint('Native config sync skipped: $e');
    }

    try {
      final initialShared = await TelephonyService.instance.consumeInitialSharedText();
      if (initialShared != null && initialShared.isNotEmpty && mounted) {
        _handleSharedWhatsAppText(initialShared);
      }
    } catch (e) {
      debugPrint('Initial shared text check skipped: $e');
    }

    try {
      final initialLead = await TelephonyService.instance.consumeInitialOpenLead();
      if (initialLead != null && mounted) {
        final id = initialLead['leadId']?.toString() ?? '';
        final openMeet = initialLead['openMeeting'] == true;
        if (id.isNotEmpty) _openLead(id, openMeet);
      }
    } catch (e) {
      debugPrint('Initial open lead check skipped: $e');
    }
  }

  void _openLead(String leadId, bool openMeeting) {
    if (!mounted) return;
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => LeadDetailScreen(
          leadId: leadId,
          openMeetingOnLoad: openMeeting,
        ),
      ),
    );
  }

  Future<void> _handleSharedWhatsAppText(String sharedText) async {
    if (!mounted) return;
    final phoneCtrl = TextEditingController();
    final textCtrl = TextEditingController(text: sharedText);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Attach Shared WhatsApp Text'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: phoneCtrl,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(
                labelText: 'Client Phone Number',
                hintText: '+919825011223',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: textCtrl,
              maxLines: 4,
              decoration: const InputDecoration(labelText: 'Shared Message'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Analyze & Save')),
        ],
      ),
    );
    if (ok != true || phoneCtrl.text.trim().isEmpty) return;

    try {
      await ApiService.instance.testTranscript(
        phone: phoneCtrl.text.trim(),
        transcript: textCtrl.text.trim(),
        source: 'whatsapp_text',
      );
      _pipelineKey.currentState?.refreshAll();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Shared WhatsApp text analyzed & attached to lead!'),
            backgroundColor: AppTheme.success,
          ),
        );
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

  @override
  Widget build(BuildContext context) {
    final pages = [
      PipelineScreen(key: _pipelineKey),
      const PermissionsSetupScreen(),
      SettingsScreen(onLogout: widget.onLogout),
    ];

    return Scaffold(
      body: IndexedStack(index: _index, children: pages),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) {
          setState(() => _index = i);
          if (i == 0) _pipelineKey.currentState?.refreshAll();
        },
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.view_kanban_outlined),
            selectedIcon: Icon(Icons.view_kanban),
            label: 'Pipeline',
          ),
          NavigationDestination(
            icon: Icon(Icons.verified_user_outlined),
            selectedIcon: Icon(Icons.verified_user),
            label: 'Setup',
          ),
          NavigationDestination(
            icon: Icon(Icons.settings_outlined),
            selectedIcon: Icon(Icons.settings),
            label: 'Settings',
          ),
        ],
      ),
    );
  }
}
