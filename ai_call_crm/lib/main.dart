import 'dart:ui';
import 'package:flutter/material.dart';
import 'screens/lead_detail_screen.dart';
import 'screens/login_screen.dart';
import 'screens/pipeline_screen.dart';
import 'screens/settings_screen.dart';
import 'screens/splash_screen.dart';
import 'services/api_service.dart';
import 'services/meeting_reminder_service.dart';
import 'services/telephony_service.dart';
import 'services/theme_service.dart';
import 'theme/app_theme.dart';
import 'utils/error_messages.dart';

final GlobalKey<NavigatorState> rootNavigatorKey = GlobalKey<NavigatorState>();

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  FlutterError.onError = (details) {
    FlutterError.presentError(details);
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    debugPrint('Uncaught platform error: $error');
    return true;
  };

  try {
    await ThemeService.instance.init();
  } catch (_) {}

  try {
    await ApiService.instance.init();
  } catch (e) {
    debugPrint('ApiService init skipped: $e');
  }

  try {
    await MeetingReminderService.instance.init(
      onTapLead: (leadId) {
        rootNavigatorKey.currentState?.push(
          MaterialPageRoute(builder: (_) => LeadDetailScreen(leadId: leadId)),
        );
      },
    );
  } catch (_) {}

  runApp(const AiCallCrmApp());
}

class AiCallCrmApp extends StatelessWidget {
  const AiCallCrmApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: ThemeService.instance,
      builder: (context, _) => MaterialApp(
        navigatorKey: rootNavigatorKey,
        title: 'AI Call CRM',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        themeMode: ThemeService.instance.mode,
        home: const _RootGate(),
      ),
    );
  }
}

class _RootGate extends StatefulWidget {
  const _RootGate();

  @override
  State<_RootGate> createState() => _RootGateState();
}

class _RootGateState extends State<_RootGate> {
  bool _showSplash = true;

  bool get _isLoggedIn =>
      ApiService.instance.token != null && ApiService.instance.token!.isNotEmpty;

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 380),
      switchInCurve: Curves.easeOut,
      switchOutCurve: Curves.easeIn,
      child: _showSplash
          ? SplashScreen(
              key: const ValueKey('splash'),
              onComplete: () {
                if (mounted) setState(() => _showSplash = false);
              },
            )
          : (!_isLoggedIn
              ? LoginScreen(
                  key: const ValueKey('login'),
                  onAuthenticated: () => setState(() {}),
                )
              : HomeShell(
                  key: const ValueKey('home'),
                  onLogout: () => setState(() {}),
                )),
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
    } catch (_) {}

    try {
      bool popupOnly = false;
      try {
        final h = await ApiService.instance.checkHealth();
        popupOnly = h['popupOnlyRegisteredLeads'] == true;
      } catch (_) {}
      await TelephonyService.instance.saveConfig({
        'baseUrl': ApiService.instance.baseUrl,
        'token': ApiService.instance.token,
        'userName': ApiService.instance.currentUser?.name ?? '',
        'simFilter': ApiService.instance.simFilter,
        'whatsappOverlayEnabled': ApiService.instance.whatsappOverlayEnabled,
        'trackingEnabled': ApiService.instance.trackingEnabled,
        'popupOnlyRegistered': popupOnly,
      });
    } catch (_) {}

    try {
      final initialShared = await TelephonyService.instance.consumeInitialSharedText();
      if (initialShared != null && initialShared.isNotEmpty && mounted) {
        _handleSharedWhatsAppText(initialShared);
      }
    } catch (_) {}

    try {
      final initialLead = await TelephonyService.instance.consumeInitialOpenLead();
      if (initialLead != null && mounted) {
        final id = initialLead['leadId']?.toString() ?? '';
        final openMeet = initialLead['openMeeting'] == true;
        if (id.isNotEmpty) _openLead(id, openMeet);
      }
    } catch (_) {}
  }

  void _openLead(String leadId, bool openMeeting) {
    if (!mounted) return;
    Navigator.of(context).push(
      PageRouteBuilder(
        pageBuilder: (_, _, _) => LeadDetailScreen(
          leadId: leadId,
          openMeetingOnLoad: openMeeting,
        ),
        transitionsBuilder: (_, anim, _, child) => FadeTransition(
          opacity: anim,
          child: SlideTransition(
            position: Tween<Offset>(
              begin: const Offset(0.04, 0),
              end: Offset.zero,
            ).animate(CurvedAnimation(parent: anim, curve: Curves.easeOutCubic)),
            child: child,
          ),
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
                hintText: '+91 98XXXXXXXX',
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
    final phone = phoneCtrl.text.trim();
    final text = textCtrl.text.trim();
    phoneCtrl.dispose();
    textCtrl.dispose();
    if (ok != true || phone.isEmpty) return;

    try {
      await ApiService.instance.testTranscript(
        phone: phone,
        transcript: text,
        source: 'whatsapp_text',
      );
      _pipelineKey.currentState?.refreshAll();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('WhatsApp message analyzed & attached.'),
            backgroundColor: AppTheme.success,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(friendlyErrorMessage(e)),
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
            icon: Icon(Icons.settings_outlined),
            selectedIcon: Icon(Icons.settings),
            label: 'Settings',
          ),
        ],
      ),
    );
  }
}
