# luci-app-serial-list

LuCI 串口列表支持：枚举系统所有串口，并为串口创建持久的 `/dev` 别名软链。
别名在开机（init 脚本）和 USB 热插拔后（`/etc/hotplug.d/tty/serial-list`）
自动恢复；Web 界面 Save & Apply 通过 ucitrack 自动触发 reload。

## 配置文件

映射关系保存在 `/etc/config/serial-list`。本包**不附带默认配置文件**，
可手动创建，或在 Web 界面（系统 -> Serial List）中添加映射。

每个映射是一个 `serial` section：

```
config serial
	option name 'ttyMS0'
	option id '5CEC032770:0'
	option locked '1'
```

### option 说明

| option   | 必填 | 说明 |
|----------|------|------|
| `name`   | 是   | 在 `/dev/` 下创建的别名软链（如 `/dev/ttyMS0`）。必须以字母开头，只能包含字母、数字、`_`、`.`、`-`，且不能与已有设备名或其他映射的别名冲突。 |
| `id`     | 是   | 串口唯一标识，即 Serial List 页面显示的绑定 ID，格式见下文。 |
| `locked` | 否   | 设为 `'1'` 表示该映射被锁定：不能从 Web 界面编辑或删除，只能通过 uci 命令或直接编辑此文件修改。 |

### id 的绑定形式

USB 串口可以使用以下任一绑定形式（即使芯片有序列号也可以用总线 ID 绑定）：

- 序列号形式：`"<usb_serial>:<ifnum>"`，如 `5CEC032770:0`
  - 全 0 或全 F 的序列号视为无效占位符，自动改用总线 ID 形式
- 总线 ID 形式：`"<busid>:<ifnum>"`，如 `2-1.2.1:0`

非 USB 串口（如 `ttyS0`）直接使用设备名作为 id。

在 Web 界面中如需按总线 ID 绑定 USB 串口，勾选映射对话框中的
"Use USB bus id"，映射列表的 Serial Port 列会相应显示总线 ID 形式。

## 示例

```
config serial
	option name 'ttyMS0'
	option id '5CEC032770:0'

config serial
	option name 'ttyZigbee'
	option id '2-1.2.1:0'
	option locked '1'
```
