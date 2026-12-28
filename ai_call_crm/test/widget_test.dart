import 'package:flutter_test/flutter_test.dart';
import 'package:ai_call_crm/main.dart';

void main() {
  testWidgets('App boots cleanly to login screen', (WidgetTester tester) async {
    await tester.pumpWidget(const AiCallCrmApp());
    expect(find.text('AI Call CRM'), findsOneWidget);
  });
}
