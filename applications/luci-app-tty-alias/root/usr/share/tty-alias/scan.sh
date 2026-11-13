#!/bin/sh
# tty-alias scan helper library
#
# Sourced by the rpcd plugin (luci.tty-alias) and the init script
# (/etc/init.d/tty-alias).  Provides:
#   serial_list_scan      - tab separated table of all tty devices
#   serial_list_info_json - scan data (plus chip identity details) as
#                           JSON, all ports or a single bound port
#
# Scan output columns:
#   <devname>\t<id>\t<busid_id>\t<dev>\t<usb>\t<busid>\t<ifnum>\t<usb_serial>
#
# "id" is the preferred binding key (chip serial based for USB when
# available); "busid_id" is the alternative binding key built from the
# USB bus id ("<busid>:<ifnum>").  Mappings in /etc/config/tty-alias
# declare which form their "id" uses via the "type" option
# (usb_chip / usb_bus / uart).

# Returns 0 if the given tty name must be skipped (pseudo terminals etc.)
# Shared by serial_list_scan and the hotplug handler.
serial_list_is_skip() {
	case "$1" in
		tty|ptmx|console|ttyprintk|tty[0-9]*) return 0 ;;
	esac
	return 1
}

# Resolve the USB busid (e.g. "2-1.2.1") and interface number for a tty
# device given the path its "device" symlink points at.
# Sets globals: _usb_busid, _usb_ifnum
_serial_list_usb_info() {
	_usb_busid=''
	_usb_ifnum=''

	local devpath="$1"
	local part="${devpath##*/}"

	# Walk up from the interface directory ("busid:cfg.ifnum") to the USB
	# device directory ("busid").  Interface must be matched first: its
	# name contains a ':' while the device name does not.
	while [ -n "$part" ] && [ "$part" != "." ] && [ "$part" != "/" ]; do
		case "$part" in
			*:*.*)
				_usb_ifnum="${part##*.}"
				# fall through to parent for the device dir
				;;
			[0-9]*-[0-9]*)
				_usb_busid="$part"
				return 0
				;;
		esac
		part="${devpath%/*}"
		devpath="$part"
		part="${devpath##*/}"
	done

	return 1
}

serial_list_scan() {
	local devname devpath devlink dev usb busid ifnum usb_serial id busid_id

	for devpath in /sys/class/tty/*; do
		[ -e "$devpath" ] || continue
		devname="${devpath##*/}"

		if serial_list_is_skip "$devname"; then
			continue
		fi

		# Resolve the device backend via the "device" symlink
		dev=''
		devlink=''
		if [ -L "$devpath/device" ]; then
			devlink="$(readlink -f "$devpath/device" 2>/dev/null)" || devlink=''
			if [ -n "$devlink" ]; then
				dev="${devlink##*/}"
			fi
		fi

		usb='0'
		busid=''
		ifnum=''
		usb_serial=''
		busid_id=''

		if [ -n "$devlink" ] && _serial_list_usb_info "$devlink"; then
			usb='1'
			if [ -r "/sys/bus/usb/devices/$_usb_busid/serial" ]; then
				# device-controlled string: drop control chars, cap length
				usb_serial="$(cat "/sys/bus/usb/devices/$_usb_busid/serial" 2>/dev/null | tr -d '\000-\037\177' | cut -b 1-64)"
			fi
			# an all-zeros or all-F serial is a bogus placeholder (not
			# unique per chip): treat it as no serial at all
			case "$usb_serial" in
				*[!0Ff]*) ;;
				*) usb_serial='' ;;
			esac
			busid_id="${_usb_busid}:${_usb_ifnum}"
			if [ -n "$usb_serial" ]; then
				id="${usb_serial}:${_usb_ifnum}"
			else
				id="$busid_id"
			fi
			busid="$_usb_busid"
			ifnum="$_usb_ifnum"
		else
			id="$devname"
			busid_id="$devname"
		fi

		printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
			"$devname" "$id" "$busid_id" "$dev" "$usb" "$busid" "$ifnum" "$usb_serial"
	done
}

# Look up a chip description via the lsusb command output
# ("Bus .. Device ..: ID <vid>:<pid> <vendor> <product>").  Used as a
# fallback when sysfs does not expose manufacturer/product strings.
# lsusb parses the full usb.ids database on every invocation which is
# slow on embedded hardware, so its output is fetched only once and
# cached in _serial_list_lsusb_cache for subsequent lookups.
# Sets global: _lsusb_name (may contain vendor and product words).
_serial_list_lsusb_cache=''

_serial_list_lsusb_name() {
	_lsusb_name=''

	local vid="$1" pid="$2" line

	if [ -z "$_serial_list_lsusb_cache" ]; then
		command -v lsusb >/dev/null 2>&1 || return 1
		_serial_list_lsusb_cache="$(lsusb 2>/dev/null)" || return 1
		[ -n "$_serial_list_lsusb_cache" ] || return 1
	fi

	line="$(printf '%s\n' "$_serial_list_lsusb_cache" | grep -m 1 "ID ${vid}:${pid} ")" || return 1

	case "$line" in
		*"ID ${vid}:${pid} "*)
			_lsusb_name="${line#*ID ${vid}:${pid} }"
			# device-controlled string: drop control chars, cap length
			_lsusb_name="$(printf '%s' "$_lsusb_name" | tr -d '\000-\037\177' | cut -b 1-64)"
			;;
	esac

	return 0
}

# Output detailed JSON info for the port matching the given binding id
# (serial based or busid based).  If no id is given, output a map of all
# ports keyed by device name.  This is a superset of the plain scan data:
# includes port type, USB bus info and chip identity (manufacturer /
# product / VID:PID / driver).
serial_list_info_json() {
	local want_id="$1"
	local devname id busid_id dev usb busid ifnum usb_serial type
	local vendor product vid pid driver drvlink
	local scanfile single

	# one fresh lsusb invocation per query, shared by all ports
	_serial_list_lsusb_cache=''

	scanfile="$(mktemp /tmp/tty-alias-info.XXXXXX)" || return 1
	serial_list_scan > "$scanfile"

	single=0
	[ -n "$want_id" ] && single=1

	json_init

	while IFS="	" read -r devname id busid_id dev usb busid ifnum usb_serial; do
		[ -n "$devname" ] || continue

		if [ "$single" = "1" ] && [ "$id" != "$want_id" ] && [ "$busid_id" != "$want_id" ]; then
			continue
		fi

		vendor='' product='' vid='' pid='' driver=''
		if [ "$usb" = "1" ] && [ -n "$busid" ]; then
			if [ -r "/sys/bus/usb/devices/$busid/manufacturer" ]; then
				vendor="$(cat "/sys/bus/usb/devices/$busid/manufacturer" 2>/dev/null | tr -d '\000-\037\177' | cut -b 1-64)"
			fi
			if [ -r "/sys/bus/usb/devices/$busid/product" ]; then
				product="$(cat "/sys/bus/usb/devices/$busid/product" 2>/dev/null | tr -d '\000-\037\177' | cut -b 1-64)"
			fi
			[ -r "/sys/bus/usb/devices/$busid/idVendor" ] && \
				vid="$(cat "/sys/bus/usb/devices/$busid/idVendor" 2>/dev/null)"
			[ -r "/sys/bus/usb/devices/$busid/idProduct" ] && \
				pid="$(cat "/sys/bus/usb/devices/$busid/idProduct" 2>/dev/null)"

			# sysfs may not expose manufacturer/product strings (CH34x
			# class devices often report only the product); fall back to
			# the name lsusb resolves for the vid:pid.  The lsusb name
			# is "<vendor> <product>"; when the sysfs product is known
			# and matches the name suffix, the remaining prefix is the
			# vendor.
			if ([ -z "$vendor" ] || [ -z "$product" ]) && [ -n "$vid" ] && [ -n "$pid" ]; then
				_serial_list_lsusb_name "$vid" "$pid"
				if [ -n "$_lsusb_name" ]; then
					if [ -z "$vendor" ] && [ -n "$product" ]; then
						case "$_lsusb_name" in
							*" $product")
								vendor="${_lsusb_name%"$product"}"
								vendor="${vendor% }"
								;;
						esac
					elif [ -z "$product" ]; then
						product="$_lsusb_name"
					fi
				fi
			fi
		fi
		drvlink="$(readlink -f "/sys/class/tty/$devname/device/driver" 2>/dev/null)" || drvlink=''
		[ -n "$drvlink" ] && driver="${drvlink##*/}"

		if [ "$usb" = "1" ]; then
			type='usb-serial'
		else
			type='uart'
		fi

		[ "$single" = "0" ] && json_add_object "$devname"

		json_add_string 'dev_name' "$devname"
		json_add_string 'dev' "$dev"
		json_add_int 'usb' "$usb"
		json_add_string 'type' "$type"
		json_add_string 'id' "$id"
		json_add_string 'busid_id' "$busid_id"
		json_add_string 'busid' "$busid"
		json_add_string 'ifnum' "$ifnum"
		json_add_string 'usb_serial' "$usb_serial"
		json_add_string 'vendor' "$vendor"
		json_add_string 'product' "$product"
		json_add_string 'vendor_id' "$vid"
		json_add_string 'product_id' "$pid"
		json_add_string 'driver' "$driver"

		[ "$single" = "0" ] && json_close_object

		[ "$single" = "1" ] && break
	done < "$scanfile"

	rm -f "$scanfile"

	json_dump
	json_cleanup
}
