import 'package:flutter/services.dart';

class TelephonyService {
  TelephonyService._();
  static final TelephonyService instance = TelephonyService._();

  static const _channel = MethodChannel('com.aicallcrm/telephony');

  void setHandler({
    void Function(String text)? onSharedText,
    void Function(String leadId, bool openMeeting)? onOpenLead,
  }) {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onSharedText' && call.arguments is String) {
        onSharedText?.call(call.arguments as String);
      } else if (call.method == 'onOpenLead' && call.arguments is Map) {
        final m = Map<String, dynamic>.from(call.arguments as Map);
        final id = m['leadId']?.toString() ?? '';
        final openMeet = m['openMeeting'] == true;
        if (id.isNotEmpty) onOpenLead?.call(id, openMeet);
      }
    });
  }

  Future<void> startCallTracking() async {
    await _channel.invokeMethod('startCallTracking');
  }

  Future<void> stopCallTracking() async {
    await _channel.invokeMethod('stopCallTracking');
  }

  Future<void> saveConfig(Map<String, dynamic> config) async {
    await _channel.invokeMethod('saveConfig', config);
  }

  Future<void> saveLeadCache(String jsonMap) async {
    try {
      await _channel.invokeMethod('saveLeadCache', jsonMap);
    } catch (_) {}
  }

  Future<bool> checkAndRequestOverlayPermission() async {
    return (await _channel.invokeMethod<bool>('checkAndRequestOverlayPermission')) ?? false;
  }

  Future<bool> checkAndRequestPhonePermissions() async {
    return (await _channel.invokeMethod<bool>('checkAndRequestPhonePermissions')) ?? false;
  }

  Future<void> openBatteryOptimizationSettings() async {
    await _channel.invokeMethod('openBatteryOptimizationSettings');
  }

  Future<void> openAccessibilitySettings() async {
    await _channel.invokeMethod('openAccessibilitySettings');
  }

  Future<String?> pickRecordingFolder() async {
    return _channel.invokeMethod<String>('pickRecordingFolder');
  }

  Future<Map<String, dynamic>> getPermissionStatus() async {
    final res = await _channel.invokeMethod<Map>('getPermissionStatus');
    return res == null ? {} : Map<String, dynamic>.from(res);
  }

  Future<Map<String, dynamic>> getSyncStatus() async {
    final res = await _channel.invokeMethod<Map>('getSyncStatus');
    return res == null ? {} : Map<String, dynamic>.from(res);
  }

  Future<void> retryPendingUploads() async {
    await _channel.invokeMethod('retryPendingUploads');
  }

  Future<void> scanMissedRecordingsNow() async {
    await _channel.invokeMethod('scanMissedRecordingsNow');
  }

  Future<void> clearPendingUploads() async {
    await _channel.invokeMethod('clearPendingUploads');
  }

  Future<void> showTestPopup() async {
    await _channel.invokeMethod('showTestPopup');
  }

  Future<String?> consumeInitialSharedText() async {
    return _channel.invokeMethod<String>('consumeInitialSharedText');
  }

  Future<Map<String, dynamic>?> consumeInitialOpenLead() async {
    final res = await _channel.invokeMethod<Map>('consumeInitialOpenLead');
    return res == null ? null : Map<String, dynamic>.from(res);
  }
}
