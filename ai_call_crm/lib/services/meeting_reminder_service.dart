import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:intl/intl.dart';
import 'package:timezone/data/latest_all.dart' as tz;
import 'package:timezone/timezone.dart' as tz;

class MeetingReminderService {
  MeetingReminderService._();
  static final MeetingReminderService instance = MeetingReminderService._();

  // New channel ID so Android immediately applies Importance.max + heads-up banner
  static const _channelId = 'meeting_reminders_v2';
  static const _channelName = 'Meeting Reminders';
  static final Int64List _vibrationPattern = Int64List.fromList([0, 450, 200, 450]);

  final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  bool _initialized = false;
  void Function(String leadId)? _onTapLead;

  void _initLocalTimezone() {
    tz.initializeTimeZones();
    final offset = DateTime.now().timeZoneOffset;
    // Common India default (IST +05:30) or match device offset dynamically
    if (offset.inMinutes == 330) {
      tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
      return;
    }
    for (final loc in tz.timeZoneDatabase.locations.values) {
      if (loc.currentTimeZone.offset == offset.inMilliseconds) {
        tz.setLocalLocation(loc);
        return;
      }
    }
    tz.setLocalLocation(tz.UTC);
  }

  Future<void> init({void Function(String leadId)? onTapLead}) async {
    _onTapLead = onTapLead;
    if (_initialized) return;
    try {
      _initLocalTimezone();

      const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
      const initSettings = InitializationSettings(android: androidInit);
      await _plugin.initialize(
        initSettings,
        onDidReceiveNotificationResponse: (resp) {
          final leadId = resp.payload?.trim() ?? '';
          if (leadId.isNotEmpty) {
            _onTapLead?.call(leadId);
          }
        },
      );

      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      if (androidPlugin != null) {
        await androidPlugin.createNotificationChannel(
          AndroidNotificationChannel(
            _channelId,
            _channelName,
            description: 'High-priority reminders 5 minutes before meetings',
            importance: Importance.max,
            playSound: true,
            enableVibration: true,
            enableLights: true,
            vibrationPattern: _vibrationPattern,
            audioAttributesUsage: AudioAttributesUsage.notificationEvent,
          ),
        );
      }

      _initialized = true;
    } catch (e) {
      debugPrint('MeetingReminderService init error: $e');
    }
  }

  Future<void> requestPermissionIfNeeded() async {
    try {
      if (!_initialized) await init();
      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      await androidPlugin?.requestNotificationsPermission();
      await androidPlugin?.requestExactAlarmsPermission();
    } catch (e) {
      debugPrint('Notification permission request skipped: $e');
    }
  }

  int _notifIdFor(String meetingId) => meetingId.hashCode & 0x7FFFFFFF;

  Future<String> scheduleMeetingReminder({
    required String meetingId,
    required String leadId,
    required String title,
    required String clientName,
    required DateTime scheduledAt,
  }) async {
    if (!_initialized) await init();
    await requestPermissionIfNeeded();

    final timeStr = DateFormat('h:mm a').format(scheduledAt.toLocal());
    final body = '$title with $clientName at $timeStr';
    final reminderTime = scheduledAt.subtract(const Duration(minutes: 5));
    final now = DateTime.now();
    final id = _notifIdFor(meetingId);

    final details = NotificationDetails(
      android: AndroidNotificationDetails(
        _channelId,
        _channelName,
        channelDescription: 'High-priority reminders 5 minutes before meetings',
        importance: Importance.max,
        priority: Priority.high,
        playSound: true,
        enableVibration: true,
        enableLights: true,
        vibrationPattern: _vibrationPattern,
        fullScreenIntent: false,
        category: AndroidNotificationCategory.reminder,
        visibility: NotificationVisibility.public,
        audioAttributesUsage: AudioAttributesUsage.notificationEvent,
        icon: '@mipmap/ic_launcher',
      ),
    );

    try {
      if (reminderTime.isBefore(now)) {
        if (scheduledAt.isAfter(now)) {
          await _plugin.show(
            id,
            'Upcoming Meeting Soon',
            body,
            details,
            payload: leadId,
          );
          return 'Reminder sent immediately (meeting is within 5 minutes).';
        }
        return 'Meeting scheduled in the past (no reminder set).';
      }

      final tzWhen = tz.TZDateTime.from(reminderTime.toLocal(), tz.local);
      try {
        await _plugin.zonedSchedule(
          id,
          'Upcoming Meeting in 5 mins',
          body,
          tzWhen,
          details,
          androidScheduleMode: AndroidScheduleMode.exactAllowWhileIdle,
          uiLocalNotificationDateInterpretation:
              UILocalNotificationDateInterpretation.absoluteTime,
          payload: leadId,
        );
      } catch (_) {
        // Fallback to inexact alarm if exact alarm permission is denied on Android 12–15+
        await _plugin.zonedSchedule(
          id,
          'Upcoming Meeting in 5 mins',
          body,
          tzWhen,
          details,
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          uiLocalNotificationDateInterpretation:
              UILocalNotificationDateInterpretation.absoluteTime,
          payload: leadId,
        );
      }

      final pending = await _plugin.pendingNotificationRequests();
      debugPrint('Scheduled reminder #$id at $tzWhen (total pending: ${pending.length})');
      return 'Reminder set for ${DateFormat('d MMM, h:mm a').format(reminderTime.toLocal())}.';
    } catch (e) {
      debugPrint('Failed to schedule meeting reminder: $e');
      return 'Meeting saved (reminder unavailable on this device).';
    }
  }

  Future<void> cancelMeetingReminder(String meetingId) async {
    try {
      if (!_initialized) await init();
      await _plugin.cancel(_notifIdFor(meetingId));
    } catch (_) {}
  }
}
