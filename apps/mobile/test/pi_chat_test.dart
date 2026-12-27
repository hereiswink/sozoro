import 'dart:async';

import 'package:ccpocket/features/pi_chat_screen.dart';
import 'package:ccpocket/models/messages.dart';
import 'package:ccpocket/services/bridge_service.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

class _Bridge extends BridgeService {
  final events = StreamController<ServerMessage>.broadcast();
  final actions = <String>[];
  String id = '';
  @override
  Stream<ServerMessage> get messages => events.stream;
  @override
  bool sendPiChat(
    String chatId,
    String action, {
    String? projectPath,
    String? text,
  }) {
    id = chatId;
    actions.add(action);
    return true;
  }

  void emit(String event, [String? text]) => events.add(
    ServerMessage.fromJson({
      'type': 'pi_event',
      'chatId': id,
      'event': event,
      'text': text,
    }),
  );
}

void main() {
  testWidgets('opens a chat, renders deltas, stops and closes on exit', (
    tester,
  ) async {
    final bridge = _Bridge();
    await tester.pumpWidget(
      MaterialApp(
        home: PiChatScreen(bridge: bridge, projectPath: '/tmp'),
      ),
    );
    await tester.tap(find.text('Start Pi session'));
    await tester.pump();
    bridge.emit('ready', 'probe');
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'first');
    await tester.tap(find.byTooltip('Send'));
    await tester.pump();
    bridge.emit('delta', 'hello');
    bridge.emit('delta', ' world');
    await tester.pumpAndSettle();
    expect(find.text('hello world'), findsOneWidget);
    await tester.tap(find.byTooltip('Stop'));
    bridge.emit('done');
    await tester.pumpAndSettle();
    expect(find.byTooltip('Send'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
    expect(bridge.actions, ['open', 'prompt', 'abort', 'close']);
    await bridge.events.close();
    bridge.dispose();
  });
}
