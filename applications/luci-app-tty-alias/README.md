# luci-app-tty-alias

LuCI 串口列表支持：枚举系统所有串口，并为串口创建持久的 `/dev` 别名软链。
别名在开机（init 脚本）和 USB 热插拔后（`/etc/hotplug.d/tty/tty-alias`）
自动恢复；Web 界面 Save & Apply 通过 ucitrack 自动触发 reload。

## 配置文件

映射关系保存在 `/etc/config/tty-alias`。本包**不附带默认配置文件**，
可手动创建，或在 Web 界面（系统 -> Serial Alias）中添加映射。

每个映射是一个 `serial` section：

```
config serial
	option name 'ttyMS0'
	option id '5CEC032770:0'
	option type 'usb_chip'
	option locked '1'
```

### option 说明

| option   | 必填 | 说明 |
|----------|------|------|
| `name`   | 是   | 在 `/dev/` 下创建的别名软链（如 `/dev/ttyMS0`）。必须以字母开头，只能包含字母、数字、`_`、`.`、`-`，且不能与已有设备名或其他映射的别名冲突。 |
| `id`     | 是   | 串口唯一标识，格式由 `type` 决定，见下文。 |
| `type`   | 是   | `id` 的绑定类型：`usb_chip`（芯片序列号形式）、`usb_bus`（USB 总线 ID 形式）、`uart`（板载串口设备名）。绑定按 `type` 精确匹配对应的 id 列；缺省或非法类型时该映射会被跳过并记录日志。 |
| `locked` | 否   | 设为 `'1'` 表示该映射被锁定：不能从 Web 界面编辑或删除，只能通过 uci 命令或直接编辑此文件修改。 |

### id 的绑定形式

- `usb_chip`：序列号形式 `"<usb_serial>:<ifnum>"`，如 `5CEC032770:0`
  - 全 0 或全 F 的序列号视为无效占位符，芯片不会生成序列号形式的 id，
    此时只能使用 `usb_bus`
- `usb_bus`：总线 ID 形式 `"<busid>:<ifnum>"`，如 `2-1.2.1:0`
- `uart`：板载串口直接使用设备名作为 id，如 `ttyS0`

在 Web 界面中通过映射对话框的 "ID Type" 下拉框选择绑定类型；无序列号的
USB 串口和板载 UART 只支持单一绑定形式，该选项会自动锁定。

## 示例

```
config serial
	option name 'ttyMS0'
	option id '5CEC032770:0'
	option type 'usb_chip'

config serial
	option name 'ttyZigbee'
	option id '2-1.2.1:0'
	option type 'usb_bus'
	option locked '1'

config serial
	option name 'ttyConsole'
	option id 'ttyS0'
	option type 'uart'
```
