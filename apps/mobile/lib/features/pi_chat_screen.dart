import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../models/messages.dart';
import '../services/bridge_service.dart';

class PiChatScreen extends StatefulWidget {
  final BridgeService bridge;
  final String projectPath;
  const PiChatScreen({
    super.key,
    required this.bridge,
    required this.projectPath,
  });

  @override
  State<PiChatScreen> createState() => _PiChatScreenState();
}

class _PiChatScreenState extends State<PiChatScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  late final TextEditingController _path;
  late final StreamSubscription<ServerMessage> _events;
  late final StreamSubscription<BridgeConnectionState> _connection;
  final _lines = <({bool user, String text})>[];
  String _id = '';
  String? _model, _error;
  bool _ready = false, _busy = false, _stopping = false;
  bool get _zh => Localizations.localeOf(context).languageCode == 'zh';

  @override
  void initState() {
    super.initState();
    _path = TextEditingController(text: widget.projectPath);
    _events = widget.bridge.messages.listen((e) {
      if (e is! PiEventMessage || e.chatId != _id) return;
      final follow = !_scroll.hasClients || _scroll.position.extentAfter < 80;
      setState(() {
        switch (e.event) {
          case 'ready':
            _ready = true;
            _model = e.text;
          case 'delta':
            if (_busy) {
              _lines.last = (
                user: false,
                text: _lines.last.text + (e.text ?? ''),
              );
            }
          case 'done':
          case 'error':
            if (_busy && _lines.last.text.isEmpty) {
              _lines.last = (
                user: false,
                text: e.text ?? (_stopping ? '■' : '—'),
              );
            }
            _busy = _stopping = false;
          case 'closed':
            _reset(e.text);
        }
      });
      if (follow) _bottom();
    });
    _connection = widget.bridge.connectionStatus.listen((state) {
      if (_id.isNotEmpty && state != BridgeConnectionState.connected) {
        setState(
          () => _reset(_zh ? '连接中断，会话已结束。' : 'Disconnected. Session ended.'),
        );
      }
    });
  }

  void _reset(String? error) {
    _id = '';
    _ready = _busy = _stopping = false;
    _error = error;
    _model = null;
  }

  void _bottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  void _send(String action) {
    final text = _input.text.trim();
    final path = _path.text.trim();
    if (action == 'prompt' && text.isEmpty) return;
    if (action == 'open' && path.isEmpty) {
      setState(() => _error = _zh ? '请填入项目绝对路径' : 'Enter a project path');
      return;
    }
    setState(() {
      if (action == 'open') {
        _id = DateTime.now().microsecondsSinceEpoch.toString();
      }
      if (!widget.bridge.sendPiChat(
        _id,
        action,
        projectPath: action == 'open' ? path : null,
        text: action == 'prompt' ? text : null,
      )) {
        _reset(_zh ? '请检查 Bridge 连接' : 'Check the Bridge connection');
        return;
      }
      _error = null;
      if (action == 'open') _lines.clear();
      if (action == 'abort') _stopping = true;
      if (action == 'prompt') {
        _busy = true;
        _lines.add((user: true, text: text));
        _lines.add((user: false, text: ''));
        _input.clear();
        _bottom();
      }
    });
  }

  @override
  void dispose() {
    _events.cancel();
    _connection.cancel();
    if (_id.isNotEmpty) widget.bridge.sendPiChat(_id, 'close');
    _input.dispose();
    _scroll.dispose();
    _path.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(_model == null ? 'Pi Chat' : 'Pi · $_model')),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                _zh
                    ? '临时文本会话 · 工具已关闭 · 退出或断线后结束'
                    : 'Text only · No tools · Ends on exit or disconnect',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              if (_error != null)
                SelectableText(_error!, style: TextStyle(color: colors.error)),
              if (_id.isEmpty) ...[
                TextField(
                  controller: _path,
                  decoration: InputDecoration(
                    labelText: _zh ? 'Mac 项目路径' : 'Project path',
                  ),
                ),
                FilledButton(
                  onPressed: () => _send('open'),
                  child: Text(_zh ? '新建 Pi 会话' : 'Start Pi session'),
                ),
              ] else if (!_ready)
                const LinearProgressIndicator(),
              Expanded(
                child: ListView.builder(
                  controller: _scroll,
                  itemCount: _lines.length,
                  itemBuilder: (_, i) {
                    final line = _lines[i];
                    return Align(
                      alignment: line.user
                          ? Alignment.centerRight
                          : Alignment.centerLeft,
                      child: Container(
                        margin: const EdgeInsets.symmetric(vertical: 6),
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(14),
                          color: line.user
                              ? colors.primaryContainer
                              : colors.surfaceContainerHigh,
                        ),
                        child: SelectableText(
                          line.text.isEmpty ? '…' : line.text,
                        ),
                      ),
                    );
                  },
                ),
              ),
              if (_ready)
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _input,
                        minLines: 1,
                        maxLines: 5,
                        maxLength: 65536,
                        decoration: InputDecoration(
                          hintText: _zh ? '给 Pi 发消息' : 'Message Pi',
                          counterText: '',
                        ),
                      ),
                    ),
                    IconButton.filled(
                      onPressed: _stopping
                          ? null
                          : () => _send(_busy ? 'abort' : 'prompt'),
                      tooltip: _busy
                          ? (_zh ? '停止' : 'Stop')
                          : (_zh ? '发送' : 'Send'),
                      icon: Icon(_busy ? Icons.stop : Icons.arrow_upward),
                    ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}
