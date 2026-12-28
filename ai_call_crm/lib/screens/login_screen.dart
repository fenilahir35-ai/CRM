import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/telephony_service.dart';
import '../theme/app_theme.dart';

class LoginScreen extends StatefulWidget {
  final VoidCallback onAuthenticated;
  const LoginScreen({super.key, required this.onAuthenticated});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _nameCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _serverCtrl = TextEditingController();

  bool _isRegister = false;
  String _role = 'Sales';
  bool _loading = false;
  bool _checkingHealth = false;
  String? _error;
  String? _healthMessage;
  bool _healthOk = false;

  @override
  void initState() {
    super.initState();
    _serverCtrl.text = ApiService.instance.baseUrl;
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _serverCtrl.dispose();
    super.dispose();
  }

  String _friendlyError(Object e) {
    final msg = e.toString().replaceFirst('Exception: ', '');
    if (msg.contains('TimeoutException') ||
        msg.contains('SocketException') ||
        msg.contains('Connection refused')) {
      return 'Cannot reach ${ApiService.instance.baseUrl}. Connect your phone to the same Wi-Fi as your PC and confirm the backend is running (or paste your deployed https:// URL when on 5G mobile data). Do not use 10.0.2.2 on a real phone.';
    }
    return msg;
  }

  Future<void> _checkHealth() async {
    setState(() {
      _checkingHealth = true;
      _healthMessage = null;
      _error = null;
    });
    try {
      await ApiService.instance.setBaseUrl(_serverCtrl.text);
      _serverCtrl.text = ApiService.instance.baseUrl;
      final data = await ApiService.instance.checkHealth();
      final ok = data['ok'] == true;
      setState(() {
        _healthOk = ok;
        if (ok) {
          final mock = data['mockModeEnabled'] == true ? ' (Mock AI Ready)' : '';
          _healthMessage = 'Connected • DB OK • STT: ${data['sttProvider']}$mock';
        } else {
          _healthMessage = 'Server reachable, DB error: ${data['dbError'] ?? 'Check .env'}';
        }
      });
    } catch (e) {
      setState(() {
        _healthOk = false;
        _healthMessage = 'Connection failed: ${_friendlyError(e)}';
      });
    } finally {
      if (mounted) setState(() => _checkingHealth = false);
    }
  }

  Future<void> _submit() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      await ApiService.instance.setBaseUrl(_serverCtrl.text);
      _serverCtrl.text = ApiService.instance.baseUrl;
      if (_isRegister) {
        await ApiService.instance.register(
          name: _nameCtrl.text.trim(),
          email: _emailCtrl.text.trim(),
          password: _passwordCtrl.text,
          role: _role,
        );
      } else {
        await ApiService.instance.login(
          _emailCtrl.text.trim(),
          _passwordCtrl.text,
        );
      }

      // Sync config to native Android layer for incoming-call overlay
      await TelephonyService.instance.saveConfig({
        'baseUrl': ApiService.instance.baseUrl,
        'token': ApiService.instance.token,
        'userName': ApiService.instance.currentUser?.name ?? '',
      });

      widget.onAuthenticated();
    } catch (e) {
      setState(() {
        _error = _friendlyError(e);
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                      color: AppTheme.primary,
                      borderRadius: BorderRadius.circular(18),
                    ),
                    child: const Row(
                      children: [
                        CircleAvatar(
                          radius: 24,
                          backgroundColor: Colors.white24,
                          child: Icon(Icons.phone_in_talk, color: Colors.white, size: 26),
                        ),
                        SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'AI Call CRM',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 22,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              Text(
                                'Smart Caller ID • AI Summaries • Pipeline',
                                style: TextStyle(color: Colors.white70, fontSize: 12.5),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 18),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Text(
                            'Backend Server URL',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: AppTheme.textSecondary,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _serverCtrl,
                                  keyboardType: TextInputType.url,
                                  decoration: const InputDecoration(
                                    hintText: 'http://192.168.1.X:5000',
                                    isDense: true,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              OutlinedButton(
                                onPressed: _checkingHealth ? null : _checkHealth,
                                child: _checkingHealth
                                    ? const SizedBox(
                                        width: 16,
                                        height: 16,
                                        child: CircularProgressIndicator(strokeWidth: 2),
                                      )
                                    : const Text('Health'),
                              ),
                            ],
                          ),
                          if (_healthMessage != null) ...[
                            const SizedBox(height: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                              decoration: BoxDecoration(
                                color: _healthOk ? AppTheme.successSoft : AppTheme.dangerSoft,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Text(
                                _healthMessage!,
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: _healthOk ? AppTheme.success : AppTheme.danger,
                                ),
                              ),
                            ),
                          ],
                          const SizedBox(height: 16),
                          SegmentedButton<bool>(
                            segments: const [
                              ButtonSegment(value: false, label: Text('Login')),
                              ButtonSegment(value: true, label: Text('Register')),
                            ],
                            selected: {_isRegister},
                            onSelectionChanged: (s) {
                              setState(() {
                                _isRegister = s.first;
                                _error = null;
                              });
                            },
                          ),
                          const SizedBox(height: 16),
                          if (_isRegister) ...[
                            TextField(
                              controller: _nameCtrl,
                              decoration: const InputDecoration(
                                labelText: 'Full Name',
                                prefixIcon: Icon(Icons.person_outline),
                              ),
                            ),
                            const SizedBox(height: 12),
                            DropdownButtonFormField<String>(
                              initialValue: _role,
                              decoration: const InputDecoration(
                                labelText: 'Team Role',
                                prefixIcon: Icon(Icons.badge_outlined),
                              ),
                              items: const ['Sales', 'Marketing', 'Operations', 'Admin']
                                  .map((r) => DropdownMenuItem(value: r, child: Text(r)))
                                  .toList(),
                              onChanged: (v) {
                                if (v != null) setState(() => _role = v);
                              },
                            ),
                            const SizedBox(height: 12),
                          ],
                          TextField(
                            controller: _emailCtrl,
                            keyboardType: TextInputType.emailAddress,
                            decoration: const InputDecoration(
                              labelText: 'Work Email',
                              prefixIcon: Icon(Icons.email_outlined),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _passwordCtrl,
                            obscureText: true,
                            decoration: const InputDecoration(
                              labelText: 'Password',
                              prefixIcon: Icon(Icons.lock_outline),
                            ),
                          ),
                          if (_error != null) ...[
                            const SizedBox(height: 12),
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: AppTheme.dangerSoft,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Text(
                                _error!,
                                style: const TextStyle(color: AppTheme.danger, fontSize: 12.5),
                              ),
                            ),
                          ],
                          const SizedBox(height: 16),
                          ElevatedButton(
                            onPressed: _loading ? null : _submit,
                            child: _loading
                                ? const SizedBox(
                                    width: 20,
                                    height: 20,
                                    child: CircularProgressIndicator(
                                      color: Colors.white,
                                      strokeWidth: 2,
                                    ),
                                  )
                                : Text(_isRegister ? 'Create Account' : 'Sign In'),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Tip: On the same Wi-Fi, use http://192.168.1.33:5000. On 5G/mobile data, deploy crm_backend to Render (or use Cloudflare Tunnel / ngrok) and paste that https:// URL.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 11.5, color: AppTheme.textMuted),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
