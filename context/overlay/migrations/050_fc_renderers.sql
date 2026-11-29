-- 050_fc_renderers.sql — v0.2.59.72：官方示范扩展声明通用 rendererKind
-- （cardType 必须声明受控 rendererKind；仅白名单 renderer：bubble-graph/timeline/stat-grid/relationship-graph）
-- 不新增表：仅更新官方 manifest 与版本记录。

UPDATE fc_extensions SET manifest =
'{"id":"com.mnation.meeting-bubbles","name":"会议工具包","version":"1.0.0","capabilities":["fc.cardType","fc.template","fc.panel","fc.action"],"cardTypes":[{"type":"meeting-bubbles","label":"会议气泡图","description":"可编辑气泡卡：会议状态/主持人/参与者/发言权重","rendererKind":"bubble-graph","mode":"preview-allowed","panel":[{"key":"title","label":"会议标题","input":"text","max":80,"required":true},{"key":"status","label":"会议状态","input":"select","options":[{"value":"planning","label":"筹备中"},{"value":"ongoing","label":"进行中"},{"value":"ended","label":"已结束"}],"default":"planning"},{"key":"host","label":"主持人","input":"text","max":40,"default":""}]}],"templates":[{"id":"parliament-meeting","name":"议会会议室","description":"自动插入会议气泡图+议程/待办+投票占位+会议纪要","cards":["meeting-bubbles","todo","vote-placeholder","minutes"]}],"actions":[{"id":"addParticipant","label":"添加参与者"},{"id":"removeParticipant","label":"移除参与者"}],"minTier":"free"}'
WHERE id = 'com.mnation.meeting-bubbles';

UPDATE fc_extension_versions SET manifest =
'{"id":"com.mnation.meeting-bubbles","name":"会议工具包","version":"1.0.0","capabilities":["fc.cardType","fc.template","fc.panel","fc.action"],"cardTypes":[{"type":"meeting-bubbles","label":"会议气泡图","description":"可编辑气泡卡：会议状态/主持人/参与者/发言权重","rendererKind":"bubble-graph","mode":"preview-allowed","panel":[{"key":"title","label":"会议标题","input":"text","max":80,"required":true},{"key":"status","label":"会议状态","input":"select","options":[{"value":"planning","label":"筹备中"},{"value":"ongoing","label":"进行中"},{"value":"ended","label":"已结束"}],"default":"planning"},{"key":"host","label":"主持人","input":"text","max":40,"default":""}]}],"templates":[{"id":"parliament-meeting","name":"议会会议室","description":"自动插入会议气泡图+议程/待办+投票占位+会议纪要","cards":["meeting-bubbles","todo","vote-placeholder","minutes"]}],"actions":[{"id":"addParticipant","label":"添加参与者"},{"id":"removeParticipant","label":"移除参与者"}],"minTier":"free"}'
WHERE extension_id = 'com.mnation.meeting-bubbles';
