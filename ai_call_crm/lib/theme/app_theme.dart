import 'package:flutter/material.dart';

class AppTheme {
  // Light tokens
  static const Color primary = Color(0xFF2563EB);
  static const Color primaryDark = Color(0xFF1D4ED8);
  static const Color indigo = Color(0xFF4F46E5);
  static const Color primarySoft = Color(0xFFEEF2FF);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color background = Color(0xFFF8FAFC);
  static const Color inputFill = Color(0xFFF1F5F9);
  static const Color border = Color(0xFFE2E8F0);
  static const Color textPrimary = Color(0xFF0F172A);
  static const Color textSecondary = Color(0xFF475569);
  static const Color textMuted = Color(0xFF94A3B8);
  static const Color success = Color(0xFF10B981);
  static const Color successSoft = Color(0xFFECFDF5);
  static const Color warning = Color(0xFFF59E0B);
  static const Color warningSoft = Color(0xFFFEF3C7);
  static const Color danger = Color(0xFFEF4444);
  static const Color dangerSoft = Color(0xFFFEE2E2);

  // Dark tokens (Linear / Attio inspired)
  static const Color darkBg = Color(0xFF0A0E17);
  static const Color darkSurface = Color(0xFF111827);
  static const Color darkInputFill = Color(0xFF1A2234);
  static const Color darkBorder = Color(0xFF232D3F);
  static const Color darkBorderStrong = Color(0xFF2E3B52);
  static const Color darkTextPrimary = Color(0xFFF3F4F6);
  static const Color darkTextSecondary = Color(0xFF9CA3AF);
  static const Color darkTextMuted = Color(0xFF6B7280);
  static const Color darkPrimary = Color(0xFF3B82F6);

  static const List<String> stages = [
    'New',
    'Contacted',
    'Quotation Sent',
    'Negotiation',
    'Won',
    'Lost',
  ];

  static Color sentimentColor(String? sentiment) {
    switch (sentiment) {
      case 'Hot':
        return success;
      case 'Warm':
        return warning;
      case 'Frustrated':
        return danger;
      case 'Cold':
        return textMuted;
      default:
        return primary;
    }
  }

  static Color stageColor(String stage) {
    switch (stage) {
      case 'New':
        return const Color(0xFF64748B);
      case 'Contacted':
        return const Color(0xFF0EA5E9);
      case 'Quotation Sent':
        return const Color(0xFF8B5CF6);
      case 'Negotiation':
        return warning;
      case 'Won':
        return success;
      case 'Lost':
        return danger;
      default:
        return primary;
    }
  }

  static bool isDark(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark;

  static Color cardSurface(BuildContext context) =>
      isDark(context) ? darkSurface : surface;

  static Color cardBorder(BuildContext context) =>
      isDark(context) ? darkBorder : border;

  static Color mutedText(BuildContext context) =>
      isDark(context) ? darkTextMuted : textMuted;

  static Color secondaryText(BuildContext context) =>
      isDark(context) ? darkTextSecondary : textSecondary;

  static Color primaryTextColor(BuildContext context) =>
      isDark(context) ? darkTextPrimary : textPrimary;

  static Color subtleTileBg(BuildContext context) =>
      isDark(context) ? const Color(0xFF1A2234) : const Color(0xFFF8FAFC);

  static Color softDangerBg(BuildContext context) =>
      isDark(context) ? const Color(0xFF450A0A) : dangerSoft;

  static Color softDangerText(BuildContext context) =>
      isDark(context) ? const Color(0xFFFCA5A5) : const Color(0xFF991B1B);

  static Color softSuccessBg(BuildContext context) =>
      isDark(context) ? const Color(0xFF064E3B) : successSoft;

  static Color softSuccessText(BuildContext context) =>
      isDark(context) ? const Color(0xFF6EE7B7) : const Color(0xFF065F46);

  static Color softWarningBg(BuildContext context) =>
      isDark(context) ? const Color(0xFF451A03) : warningSoft;

  static Color softWarningText(BuildContext context) =>
      isDark(context) ? const Color(0xFFFDE68A) : const Color(0xFF854D0E);

  static Color softPrimaryBg(BuildContext context) =>
      isDark(context) ? const Color(0xFF1E3A8A) : primarySoft;

  static Color softPrimaryText(BuildContext context) =>
      isDark(context) ? const Color(0xFF93C5FD) : primaryDark;

  static TextTheme _buildTextTheme(Color primaryText, Color secondaryText) {
    return TextTheme(
      headlineSmall: TextStyle(
        fontSize: 22,
        fontWeight: FontWeight.w700,
        color: primaryText,
        letterSpacing: -0.3,
      ),
      titleMedium: TextStyle(
        fontSize: 16.5,
        fontWeight: FontWeight.w600,
        color: primaryText,
      ),
      titleSmall: TextStyle(
        fontSize: 15,
        fontWeight: FontWeight.w600,
        color: primaryText,
      ),
      bodyLarge: TextStyle(fontSize: 15, height: 1.4, color: primaryText),
      bodyMedium: TextStyle(fontSize: 14, height: 1.4, color: primaryText),
      bodySmall: TextStyle(fontSize: 12.5, height: 1.35, color: secondaryText),
      labelLarge: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
      labelMedium: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
      labelSmall: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500),
    );
  }

  static ThemeData light() {
    final scheme = ColorScheme.fromSeed(
      seedColor: primary,
      brightness: Brightness.light,
      primary: primary,
      secondary: indigo,
      surface: surface,
    );
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      colorScheme: scheme,
      scaffoldBackgroundColor: background,
      textTheme: _buildTextTheme(textPrimary, textSecondary),
      appBarTheme: const AppBarTheme(
        backgroundColor: background,
        foregroundColor: textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: textPrimary,
          fontSize: 20,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
        ),
      ),
      cardTheme: CardThemeData(
        color: surface,
        elevation: 0,
        shadowColor: const Color(0x140F172A),
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
          side: const BorderSide(color: border),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: inputFill,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: primary, width: 1.6),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: primary,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size.fromHeight(50),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: textPrimary,
          side: const BorderSide(color: border),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: surface,
        indicatorColor: primarySoft,
        elevation: 3,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: 12.5,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? primary : textMuted,
          );
        }),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      ),
      dividerColor: border,
    );
  }

  static ThemeData dark() {
    final scheme = ColorScheme.fromSeed(
      seedColor: darkPrimary,
      brightness: Brightness.dark,
      primary: darkPrimary,
      secondary: const Color(0xFF6366F1),
      surface: darkSurface,
    );
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: darkBg,
      textTheme: _buildTextTheme(darkTextPrimary, darkTextSecondary),
      appBarTheme: const AppBarTheme(
        backgroundColor: darkBg,
        foregroundColor: darkTextPrimary,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: darkTextPrimary,
          fontSize: 20,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
        ),
      ),
      cardTheme: CardThemeData(
        color: darkSurface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
          side: const BorderSide(color: darkBorder),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: darkInputFill,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: darkPrimary, width: 1.6),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: darkPrimary,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size.fromHeight(50),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: darkTextPrimary,
          side: const BorderSide(color: darkBorder),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: darkSurface,
        indicatorColor: const Color(0xFF1E3A8A),
        elevation: 4,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: 12.5,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? const Color(0xFF60A5FA) : darkTextMuted,
          );
        }),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: darkSurface,
        titleTextStyle: const TextStyle(color: darkTextPrimary, fontSize: 18, fontWeight: FontWeight.w700),
        contentTextStyle: const TextStyle(color: darkTextSecondary, fontSize: 14.5),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      ),
      snackBarTheme: const SnackBarThemeData(
        backgroundColor: Color(0xFF334155),
        contentTextStyle: TextStyle(color: darkTextPrimary, fontSize: 14),
      ),
      datePickerTheme: const DatePickerThemeData(
        backgroundColor: darkSurface,
        headerForegroundColor: darkTextPrimary,
        surfaceTintColor: Colors.transparent,
      ),
      timePickerTheme: const TimePickerThemeData(
        backgroundColor: darkSurface,
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: darkSurface,
        surfaceTintColor: Colors.transparent,
      ),
      chipTheme: const ChipThemeData(
        backgroundColor: Color(0xFF273449),
        labelStyle: TextStyle(color: darkTextPrimary),
        side: BorderSide(color: darkBorderStrong),
      ),
      dividerColor: darkBorder,
    );
  }
}
