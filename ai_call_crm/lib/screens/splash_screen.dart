import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

class SplashScreen extends StatefulWidget {
  final VoidCallback onComplete;
  const SplashScreen({super.key, required this.onComplete});

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen>
    with TickerProviderStateMixin {
  late final AnimationController _introCtrl;
  late final AnimationController _pulseCtrl;
  late final Animation<double> _logoScale;
  late final Animation<double> _logoFade;
  late final Animation<double> _textFade;

  @override
  void initState() {
    super.initState();
    _introCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2400),
    );
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    )..repeat();

    _logoScale = Tween<double>(begin: 0.72, end: 1.0).animate(
      CurvedAnimation(
        parent: _introCtrl,
        curve: const Interval(0.0, 0.35, curve: Curves.easeOutBack),
      ),
    );
    _logoFade = CurvedAnimation(
      parent: _introCtrl,
      curve: const Interval(0.0, 0.25, curve: Curves.easeOut),
    );
    _textFade = CurvedAnimation(
      parent: _introCtrl,
      curve: const Interval(0.22, 0.55, curve: Curves.easeOut),
    );

    _introCtrl.addStatusListener((status) {
      if (status == AnimationStatus.completed && mounted) {
        widget.onComplete();
      }
    });
    _introCtrl.forward();
  }

  @override
  void dispose() {
    _pulseCtrl.dispose();
    _introCtrl.dispose();
    super.dispose();
  }

  Widget _rippleRing(double phase, bool isDark) {
    final t = (_pulseCtrl.value + phase) % 1.0;
    final size = 90.0 + (t * 140.0);
    final alpha = ((1.0 - t) * (isDark ? 0.35 : 0.26)).clamp(0.0, 1.0);
    final color = isDark ? const Color(0xFF60A5FA) : AppTheme.primary;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(
          color: color.withValues(alpha: alpha),
          width: 2.0,
        ),
      ),
    );
  }

  Widget _waveBars(bool isDark) {
    final color = isDark ? const Color(0xFF60A5FA) : AppTheme.primary;
    return AnimatedBuilder(
      animation: _pulseCtrl,
      builder: (_, _) {
        final v = _pulseCtrl.value * math.pi * 2;
        return Row(
          mainAxisSize: MainAxisSize.min,
          children: List.generate(5, (i) {
            final wave = (math.sin(v + i * 0.85) + 1) / 2;
            final h = 10.0 + wave * 18.0;
            return Container(
              width: 4.5,
              height: h,
              margin: const EdgeInsets.symmetric(horizontal: 3),
              decoration: BoxDecoration(
                color: color.withValues(alpha: 0.45 + wave * 0.55),
                borderRadius: BorderRadius.circular(4),
              ),
            );
          }),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final isDark = AppTheme.isDark(context);
    return Scaffold(
      body: Container(
        width: double.infinity,
        height: double.infinity,
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: isDark
                ? const [Color(0xFF0B1220), Color(0xFF152033)]
                : const [Color(0xFFEEF2FF), Color(0xFFF3F6FB), Color(0xFFFFFFFF)],
          ),
        ),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // Centered logo emblem with layered radar/pulse rings
              SizedBox(
                width: 240,
                height: 240,
                child: AnimatedBuilder(
                  animation: _pulseCtrl,
                  builder: (_, child) => Stack(
                    alignment: Alignment.center,
                    children: [
                      _rippleRing(0.0, isDark),
                      _rippleRing(0.33, isDark),
                      _rippleRing(0.66, isDark),
                      child!,
                    ],
                  ),
                  child: FadeTransition(
                    opacity: _logoFade,
                    child: ScaleTransition(
                      scale: _logoScale,
                      child: Container(
                        width: 88,
                        height: 88,
                        decoration: BoxDecoration(
                          gradient: const LinearGradient(
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                            colors: [AppTheme.primary, AppTheme.indigo],
                          ),
                          borderRadius: BorderRadius.circular(26),
                          boxShadow: [
                            BoxShadow(
                              color: AppTheme.primary.withValues(alpha: 0.36),
                              blurRadius: 28,
                              offset: const Offset(0, 12),
                            ),
                          ],
                        ),
                        child: const Stack(
                          alignment: Alignment.center,
                          children: [
                            Icon(
                              Icons.phone_in_talk_rounded,
                              color: Colors.white,
                              size: 40,
                            ),
                            Positioned(
                              top: 13,
                              right: 13,
                              child: Icon(
                                Icons.auto_awesome,
                                color: Color(0xFFFDE047),
                                size: 17,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 6),
              FadeTransition(
                opacity: _textFade,
                child: Column(
                  children: [
                    Text(
                      'AI Call CRM',
                      style: TextStyle(
                        fontSize: 28,
                        fontWeight: FontWeight.w800,
                        letterSpacing: -0.5,
                        color: isDark
                            ? AppTheme.darkTextPrimary
                            : AppTheme.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Smart Call Tracking & AI Sales Insights',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                        color: AppTheme.mutedText(context),
                      ),
                    ),
                    const SizedBox(height: 22),
                    SizedBox(height: 30, child: _waveBars(isDark)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
