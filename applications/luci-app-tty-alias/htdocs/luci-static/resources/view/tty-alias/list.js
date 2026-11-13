'use strict';
'require ui';
'require dom';
'require uci';
'require rpc';
'require view';
'require form';

/* id: binding key (serial based or busid based); omit for all ports.
 * The response is a superset of the plain scan data and doubles as the
 * port enumeration (no separate getSerials call needed). */
const callSerialInfo = rpc.declare({
	object: 'luci.tty-alias',
	method: 'getSerialInfo',
	params: [ 'id' ],
	expect: { '': {} }
});

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(callSerialInfo(null), {}),
			uci.load('tty-alias')
		]);
	},

	render([serials]) {
		let m, s, o;

		/* byAny: any binding id form -> port entry of that port */
		const byAny = {};
		const infoMap = serials || {};

		m = new form.Map('tty-alias',
			_('Serial Alias Configuration'),
			_('Creates persistent /dev aliases for serial ports. Aliases are restored on boot and after USB hotplug events. Each mapping selects a binding id type: USB chip serial, USB bus id or UART device name. Mappings marked "locked" cannot be edited from the web UI; change them via uci or /etc/config/tty-alias.'));

		s = m.section(form.GridSection, 'serial', '');
		s.anonymous = true;
		s.addremove = true;
		s.addbtntitle = _('Add Serial Mapping');
		s.nodescriptions = true;

		const isLocked = function(section_id) {
			return uci.get('tty-alias', section_id, 'locked') == '1';
		};

		/* make an option display-only and unsavable for locked sections */
		const protectLocked = function(opt) {
			const origRender = opt.renderWidget;
			const origFormvalue = opt.formvalue;
			const origValidate = opt.validate;

			opt.renderWidget = function(section_id, option_index) {
				if (isLocked(section_id)) {
					const val = this.cfgvalue(section_id);
					return E('div', {},
						(val != null && byAny[val] && byAny[val].id != null)
							? idLabel(byAny[val]) : (val || '-'));
				}
				return origRender.apply(this, arguments);
			};
			opt.formvalue = function(section_id) {
				if (isLocked(section_id))
					return this.cfgvalue(section_id);
				return origFormvalue.apply(this, arguments);
			};
			opt.validate = function(section_id, value) {
				if (isLocked(section_id))
					return true;
				return origValidate ? origValidate.apply(this, arguments) : true;
			};
		};

		const idLabel = function(p) {
			return p.usb
				? 'USB %s (%s)'.format(p.id, p.dev_name)
				: p.dev_name;
		};

		o = s.option(form.Value, 'name', _('Alias'));
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (!value)
				return _('Expecting a non-empty value');

			if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(value))
				return _('Must start with a letter and contain only letters, digits, "_", "." or "-"');

			if (Object.prototype.hasOwnProperty.call(serials, value))
				return _('Must not conflict with an existing device name');

			const sections = uci.sections('tty-alias', 'serial');
			for (let i = 0; i < sections.length; i++) {
				if (sections[i]['.name'] == section_id)
					continue;
				if (sections[i].name == value)
					return _('Alias already used by another mapping');
			}

			return true;
		};
		protectLocked(o);

		/* registered before the id option so its widget state is
		 * available while the id option is written */
		const typeLabels = {
			'usb_chip': _('USB chip serial'),
			'usb_bus': _('USB bus id'),
			'uart': _('UART device name')
		};

		const typeOpt = s.option(form.ListValue, 'type', _('ID Type'));
		typeOpt.rmempty = false;
		typeOpt.default = 'usb_chip';
		typeOpt.description = _('Selects the binding form of the stored id: the chip serial number, the USB bus id, or the device name itself for onboard UARTs.');
		Object.keys(typeLabels).forEach(function(t) {
			typeOpt.value(t, typeLabels[t]);
		});

		typeOpt.cfgvalue = function(section_id) {
			return uci.get('tty-alias', section_id, 'type') || this.default;
		};

		typeOpt.textvalue = function(section_id) {
			const v = this.cfgvalue(section_id);
			return (v != null && typeLabels[v] != null) ? typeLabels[v] : (v || '-');
		};
		protectLocked(typeOpt);

		/* the forced id type for a given port: USB without a chip
		 * serial number can only bind by busid, onboard UARTs only by
		 * device name; null when the port allows a free choice */
		const forcedType = function(meta) {
			if (meta == null)
				return null;

			if (meta.usb != 1)
				return 'uart';

			if (meta.busid_id != null && meta.busid_id == meta.id)
				return 'usb_bus';

			return null;
		};

		/* locate the id type widget of the given section; the grid
		 * renders the option as text only, so the widget exists in
		 * modal dialogs (and editable grid cells) exclusively */
		const setTypeLock = function(section_id, meta) {
			const frame = document.getElementById('cbid.tty-alias.%s.type'.format(section_id));

			if (frame == null)
				return;

			const force = forcedType(meta);

			if (force != null) {
				const widget = dom.findClassInstance(frame);

				if (widget != null && typeof widget.setValue == 'function')
					widget.setValue(force);

				frame.setAttribute('disabled', 'disabled');
			}
			else {
				frame.removeAttribute('disabled');
			}
		};

		/* keep the stored binding id in sync with the selected type:
		 * the id option is not written when the port selection is
		 * unchanged, so a type-only change would otherwise leave the
		 * stored id in the other binding form */
		const syncStoredId = function(section_id, wantType) {
			const stored = uci.get('tty-alias', section_id, 'id');
			const meta = stored != null ? byAny[stored] : null;

			if (meta && meta.busid_id != null && meta.id != null && meta.id != meta.busid_id) {
				const want = (wantType == 'usb_bus') ? meta.busid_id : meta.id;

				if (stored != want)
					uci.set('tty-alias', section_id, 'id', want);
			}
		};
		typeOpt.write = function(section_id, formval) {
			syncStoredId(section_id, formval);
			return form.ListValue.prototype.write.call(this, section_id, formval);
		};

		const typeRender = typeOpt.renderWidget;

		/* apply the forced read-only state at widget render time */
		typeOpt.renderWidget = function(section_id, option_index) {
			const node = typeRender.apply(this, arguments);
			const stored = uci.get('tty-alias', section_id, 'id');

			setTypeLock(section_id, stored != null ? byAny[stored] : null);

			return node;
		};

		const idOpt = s.option(form.ListValue, 'id', _('Serial Port'));
		idOpt.rmempty = false;

		const seen = {};
		Object.keys(serials).sort().forEach(function(devname) {
			const p = serials[devname];

			if (seen[p.id])
				return;
			seen[p.id] = true;

			byAny[p.id] = p;
			if (p.busid_id != null)
				byAny[p.busid_id] = p;

			idOpt.value(p.id, idLabel(p));
		});

		/* keep stored values for ports that are currently not present:
		 * add them once here (not in load(), which GridSection invokes
		 * once per row and would append duplicates) */
		uci.sections('tty-alias', 'serial').forEach(function(sct) {
			const val = sct.id;

			if (val == null || seen[val])
				return;
			seen[val] = true;

			idOpt.value(val, '%s (%s)'.format(val, _('not present')));
		});

		/* display the chip serial-form id in the widget even when the
		 * stored id is busid based; convert back on save per the
		 * selected id type */
		idOpt.cfgvalue = function(section_id) {
			const stored = uci.get('tty-alias', section_id, 'id');
			if (stored == null)
				return null;

			const meta = byAny[stored];
			return (meta && meta.id != null) ? meta.id : stored;
		};
		idOpt.write = function(section_id, formval) {
			let store = formval;

			/* the type widget lives in the modal clone (the grid shows
			 * the type as text only), so read its value from the DOM
			 * instead of typeOpt.formvalue */
			const frame = document.getElementById('cbid.tty-alias.%s.type'.format(section_id));
			const widget = (frame != null) ? dom.findClassInstance(frame) : null;
			const tval = (widget != null && typeof widget.getValue == 'function')
				? widget.getValue() : null;

			if (tval == 'usb_bus') {
				const meta = byAny[formval];
				if (meta && meta.busid_id != null)
					store = meta.busid_id;
			}

			return form.ListValue.prototype.write.call(this, section_id, store);
		};
		idOpt.onchange = function(ev, section_id, value) {
			/* refresh the port details box of the section being edited
			 * while the user switches ports */
			document.querySelectorAll('[data-srl-info="%s"]'.format(section_id))
				.forEach(function(el) {
					dom.content(el, buildInfoBox(section_id, value));
				});

			/* lock the id type for ports that only support one binding
			 * form (USB without chip serial, onboard UART) */
			setTypeLock(section_id, value != null ? byAny[value] : null);
		};
		protectLocked(idOpt);

		/* usb_bus typed mappings bind by busid: the grid column shows
		 * the bus id instead of the chip serial label */
		const isBusidBound = function(section_id) {
			return uci.get('tty-alias', section_id, 'type') == 'usb_bus';
		};

		/* grid column text: GridSection renders non-editable options
		 * via textvalue (not renderWidget) */
		idOpt.textvalue = function(section_id) {
			const stored = uci.get('tty-alias', section_id, 'id');
			const meta = stored != null ? byAny[stored] : null;

			if (isBusidBound(section_id) && meta != null)
				return 'USB %s (%s)'.format(stored, meta.dev_name);

			return (meta && meta.id != null) ? idLabel(meta) : (stored || '-');
		};

		/* block deletion of locked sections */
		s.handleRemove = function(ev, section_id) {
			if (isLocked(section_id)) {
				ui.addNotification(null,
					E('p', _('This mapping is locked and cannot be modified from the web UI. Edit /etc/config/tty-alias manually to change it.')),
					'error');
				return Promise.resolve();
			}
			return form.GridSection.prototype.handleRemove.apply(this, arguments);
		};

		o = s.option(form.DummyValue, '_devname', _('Device Path'));
		o.modalonly = false;
		o.cfgvalue = function(section_id) {
			const id = uci.get('tty-alias', section_id, 'id');
			const meta = id != null ? byAny[id] : null;
			return (meta && meta.dev_name != null) ? meta.dev_name : '-';
		};

		o = s.option(form.DummyValue, '_status', _('Present'));
		o.modalonly = false;
		o.textvalue = function(section_id) {
			const id = uci.get('tty-alias', section_id, 'id');
			const meta = id != null ? byAny[id] : null;

			if (meta)
				return E('span', { 'class': 'label label-success' }, _('present'));

			return E('span', { 'class': 'label label-warning' }, _('not present'));
		};

		o = s.option(form.DummyValue, '_locked', _('Locked'));
		o.modalonly = false;
		o.textvalue = function(section_id) {
			if (uci.get('tty-alias', section_id, 'locked') == '1')
				return E('span', { 'class': 'label label-warning' }, _('locked'));

			return '-';
		};

		/* detail rows for the port bound by the given id; null when the
		 * port is absent.  Shared by the grid cell (chip + tooltip) and
		 * the modal dialog (full box) */
		const buildInfoRows = function(bindId) {
			const meta = bindId != null ? byAny[bindId] : null;
			const info = meta ? (infoMap[meta.dev_name] || {}) : null;

			if (!meta || !info.dev_name)
				return null;

			const rows = [
				[_('Port Type'), info.type == 'usb-serial' ? _('USB serial') : _('UART')]
			];

			if (info.busid)
				rows.push([_('USB Bus'), '%s:%s'.format(info.busid, info.ifnum || '0')]);

			if (info.usb_serial)
				rows.push([_('USB Serial'), info.usb_serial]);

			if (info.vendor)
				rows.push([_('Vendor'), info.vendor]);

			if (info.product)
				rows.push([_('Chip Model'), info.product]);

			if (info.vendor_id || info.product_id)
				rows.push([_('USB VID/PID'), '%s:%s'.format(
					info.vendor_id || '-', info.product_id || '-')]);

			if (info.driver)
				rows.push([_('Driver'), info.driver]);

			return rows;
		};

		/* full details box for the modal dialog; the data attribute
		 * marks the box so the id option's onchange handler can refresh
		 * it in place while the user switches ports */
		const buildInfoBox = function(section_id, bindId) {
			const box = E('div', {
				'data-srl-info': section_id,
				'style': 'white-space:nowrap'
			});
			const rows = buildInfoRows(bindId);

			if (rows == null) {
				box.appendChild(E('span', {}, '-'));
				return box;
			}

			rows.forEach(function(r) {
				box.appendChild(E('div', {}, [
					E('strong', {}, r[0] + ': '),
					r[1]
				]));
			});

			return box;
		};

		o = s.option(form.DummyValue, '_info', _('Port Details'));

		/* grid column: only a short vendor/model label to keep the row
		 * height small, full details shown on hover via abbr title */
		o.textvalue = function(section_id) {
			const stored = uci.get('tty-alias', section_id, 'id');
			const meta = stored != null ? byAny[stored] : null;
			const info = meta ? (infoMap[meta.dev_name] || {}) : null;
			const rows = buildInfoRows(stored);

			if (rows == null)
				return '-';

			const parts = [];
			if (info.vendor)
				parts.push(info.vendor);
			if (info.product)
				parts.push(info.product);
			if (info.vendor_id)
				parts.push('(%s:%s)'.format(info.vendor_id, info.product_id || '-'));

			const chip = parts.join(' ');

			if (chip == '')
				return '-';

			return E('abbr', {
				'title': rows.map(function(r) {
					return '%s: %s'.format(r[0], r[1]);
				}).join('\n'),
				'style': 'cursor:help'
			}, chip);
		};

		/* modal dialog: the modal renders via renderWidget (not
		 * textvalue) and the base DummyValue widget would print a
		 * literal "null" since _info has no uci value */
		o.renderWidget = function(section_id) {
			let val = idOpt.formvalue(section_id);

			if (val == null || val == '')
				val = idOpt.cfgvalue(section_id);

			return buildInfoBox(section_id, val);
		};

		return m.render();
	}
});
