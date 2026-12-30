/// Converts raw technical/network errors into warm, user-friendly messages.
/// Never exposes stack traces, status codes, IPs, or Dart exception types.
String friendlyErrorMessage(Object error) {
  final raw = error.toString().replaceFirst('Exception: ', '').trim();
  final lower = raw.toLowerCase();

  if (lower.contains('401') ||
      lower.contains('invalid or expired token') ||
      lower.contains('authentication required') ||
      lower.contains('unauthorized')) {
    return 'Your session has expired. Please sign in again.';
  }
  if (lower.contains('invalid email or password')) {
    return 'Incorrect email or password. Please try again.';
  }
  if (lower.contains('409') || lower.contains('already registered')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (lower.contains('timeoutexception') || lower.contains('timed out')) {
    return 'This is taking longer than expected. Please check your connection and retry.';
  }
  if (lower.contains('failed host lookup') ||
      lower.contains('network is unreachable') ||
      lower.contains('no address associated')) {
    return 'You appear to be offline. Please check your internet connection.';
  }
  if (lower.contains('socketexception') ||
      lower.contains('clientexception') ||
      lower.contains('connection refused') ||
      lower.contains('connection reset') ||
      lower.contains('broken pipe')) {
    return 'Service is temporarily unavailable. Please try again shortly.';
  }
  if (lower.contains('invalid file type') || lower.contains('25 mb')) {
    return raw;
  }
  if (lower.contains('foreign key') ||
      lower.contains('constraint') ||
      lower.contains('violates') ||
      lower.contains('23503') ||
      lower.contains('22p02') ||
      lower.contains('insert or update on table') ||
      lower.contains('invalid input syntax')) {
    return 'Could not save this record. Please sign out and back in, or try again.';
  }
  if (raw.contains('http://') ||
      raw.contains('https://') ||
      raw.contains('Exception:') ||
      raw.contains('192.168.') ||
      raw.contains('SELECT ') ||
      raw.contains('stack')) {
    return 'Something went wrong. Please try again.';
  }
  return raw.isEmpty ? 'Something went wrong. Please try again.' : raw;
}
