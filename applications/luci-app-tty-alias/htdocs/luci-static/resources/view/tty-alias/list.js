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

/* state of every configured alias mapping: array of
 * { section, name, id, type, locked, status, dev, target } with
 * status: ok / stale / missing / conflict / absent / invalid */
const callMappingInfo = rpc.declare({
	object: 'luci.tty-alias',
	method: 'getMappingInfo',
	expect: { '': {} }
});

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(callSerialInfo(null), {}),
			L.resolveDefault(callMappingInfo(), {}),
			uci.load('tty-alias')
		]);
	},

	render([serials, mappingInfo]) {
		let m, s, o;

		/* byAny: any binding id form -> port entry of that port */
		const byAny = {};
		const infoMap = serials || {};

		/* alias mapping state keyed by uci section id */
		const statusMap = {};
		const mappingList = (mappingInfo && mappingInfo.mappings) || [];
		const failedMappings = [];

		mappingList.forEach(function(mi) {
			statusMap[mi.section] = mi;

			if (mi.status != 'ok')
				failedMappings.push(mi);
		});

		/* id type each mapping was opened for edit with; port switches
		 * restore it whenever the selected port supports it */
		const initialTypes = {};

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

			/* restrict the id type choices to the forms the selected
			 * port supports; the type widget is already part of the
			 * document here (the modal was inserted before the user
			 * could interact), so locate it by element id */
			setTypeLock(document.getElementById('cbid.tty-alias.%s.type'.format(section_id)),
				value != null ? byAny[value] : null, section_id);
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

		/* the id type forms a given port supports: onboard UARTs only
		 * by device name, USB without a chip serial number by bus id
		 * or device name, USB with a chip serial by all three forms;
		 * all types apply when no port is selected yet */
		const allowedTypes = function(meta) {
			if (meta == null)
				return Object.keys(typeLabels);

			if (meta.usb != 1)
				return [ 'uart' ];

			if (meta.busid_id != null && meta.busid_id == meta.id)
				return [ 'usb_bus', 'uart' ];

			return Object.keys(typeLabels);
		};

		/* restrict the id type choices of the given widget node to the
		 * ones the selected port actually supports.  Takes the widget
		 * node directly: renderWidget() runs before the modal DOM is
		 * inserted into the document, so lookups by element id would
		 * silently fail there */
		const setTypeLock = function(frame, meta, section_id) {
			if (frame == null)
				return;

			const allowed = allowedTypes(meta);

			/* the ListValue widget markup differs between LuCI builds:
			 * upstream renders a cbi-dropdown (ul/li entries), the
			 * vendor firmware a native select with option elements.
			 * Both lists are rebuilt in the canonical typeLabels order
			 * so the visible choice order never changes */
			const ul = frame.querySelector('ul');
			const sel = (ul == null) ? frame.querySelector('select') : null;

			if (ul != null) {
				const entries = {};

				ul.querySelectorAll('li[data-value]').forEach(function(li) {
					entries[li.getAttribute('data-value')] = li;
					li.parentNode.removeChild(li);
				});

				let ref = ul.firstElementChild;

				Object.keys(typeLabels).forEach(function(t) {
					if (allowed.indexOf(t) == -1)
						return;

					const li = entries[t] ||
						E('li', { 'data-value': t }, typeLabels[t]);

					ul.insertBefore(li, ref);
					ref = li.nextSibling;
				});
			}
			else if (sel != null) {
				while (sel.firstChild)
					sel.removeChild(sel.firstChild);

				Object.keys(typeLabels).forEach(function(t) {
					if (allowed.indexOf(t) != -1)
						sel.appendChild(
							E('option', { 'value': t }, typeLabels[t]));
				});
			}

			/* new mappings reset to the first supported choice on every
			 * port switch; editing keeps the type the mapping was
			 * opened with when the port supports it, else holds on to
			 * the current choice if still valid */
			const widget = dom.findClassInstance(frame);

			if (widget != null && typeof widget.setValue == 'function') {
				const orig = initialTypes[section_id];
				const isNew = uci.get('tty-alias', section_id, 'id') == null;
				let want;

				if (isNew) {
					want = allowed[0];
				}
				else if (orig != null && allowed.indexOf(orig) != -1) {
					want = orig;
				}
				else {
					const cur = widget.getValue();

					want = (cur != null && cur != '' &&
						allowed.indexOf(cur) != -1) ? cur : allowed[0];
				}

				widget.setValue(want);
			}

			/* single-choice ports cannot switch the type at all */
			const widgetEl = (sel != null) ? sel : frame;

			if (allowed.length == 1)
				widgetEl.setAttribute('disabled', 'disabled');
			else
				widgetEl.removeAttribute('disabled');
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

		/* cfgvalue must return the raw stored value, not the default:
		 * when "option type" is missing from the uci section, the
		 * default fallback makes parse() consider the untouched widget
		 * unchanged and skip write(), so the type would never be
		 * persisted (the init script then rejects the mapping) */
		typeOpt.cfgvalue = function(section_id) {
			return uci.get('tty-alias', section_id, 'type');
		};

		const typeRender = typeOpt.renderWidget;

		/* apply the supported-choices filtering at widget render time;
		 * freshly added sections have no stored id yet, so fall back
		 * to the serial port dropdown's default (first) choice */
		typeOpt.renderWidget = function(section_id, option_index) {
			const node = typeRender.apply(this, arguments);

			initialTypes[section_id] = this.cfgvalue(section_id);

			let val = uci.get('tty-alias', section_id, 'id');

			if ((val == null || val == '') &&
			    Array.isArray(idOpt.keylist) && idOpt.keylist.length > 0)
				val = idOpt.keylist[0];

			setTypeLock(node, (val != null && val != '') ? byAny[val] : null,
				section_id);

			return node;
		};

		/* block deletion of locked sections.  The argument order of
		 * handleRemove differs between LuCI builds (upstream passes
		 * (ev, section_id), some firmware (section_id, ev)), so pick
		 * the string argument instead of relying on positions */
		s.handleRemove = function(a, b) {
			const section_id = (typeof a == 'string') ? a : b;

			if (isLocked(section_id)) {
				ui.addNotification(null,
					E('p', _('This mapping is locked and cannot be modified from the web UI. Edit /etc/config/tty-alias manually to change it.')),
					'error');
				return Promise.resolve();
			}
			return form.GridSection.prototype.handleRemove.apply(this, arguments);
		};

		/* do not even offer the delete button for locked rows;
		 * handleRemove above stays as a guard against stale buttons */
		const rowActionsRender = s.renderRowActions;
		s.renderRowActions = function(section_id, more_title) {
			const td = rowActionsRender.apply(this, arguments);

			if (isLocked(section_id)) {
				const del = td.querySelector('.cbi-button-remove');

				if (del != null) {
					del.setAttribute('disabled', 'disabled');
					del.setAttribute('title',
						_('This mapping is locked and cannot be modified from the web UI. Edit /etc/config/tty-alias manually to change it.'));
				}
			}

			return td;
		};

		/* mapping state column replacing the plain device path: shows
		 * whether /dev/<alias> exists and points at the mapped port */
		o = s.option(form.Flag, 'overwrite', _('Overwrite existing node'));
		o.modalonly = true;
		o.rmempty = true;
		o.default = false;
		o.description = _('If /dev/<alias> already exists as a real device node, remove it and create the serial alias link anyway.');
		protectLocked(o);

		o = s.option(form.DummyValue, '_link', _('Mapping Status'));
		o.modalonly = false;
		o.textvalue = function(section_id) {
			const mi = statusMap[section_id];

			if (mi == null)
				return E('span', { 'class': 'label label-warning' }, _('not applied'));

			switch (mi.status) {
				case 'ok':
					return E('span', {
						'class': 'label label-success',
						'title': '/dev/%s -> /dev/%s'.format(mi.name, mi.dev)
					}, 'OK');

				case 'absent':
					return E('span', {
						'class': 'label label-warning',
						'title': '/dev/%s'.format(mi.name)
					}, _('not present'));

				case 'stale':
					return E('span', {
						'class': 'label label-warning',
						'title': '/dev/%s -> /dev/%s (%s)'.format(
							mi.name, mi.target, mi.dev)
					}, _('link outdated'));
			}

			const labels = {
				'missing': _('not applied'),
				'conflict': _('node conflict'),
				'invalid': _('invalid config')
			};

			return E('span', {
				'class': 'label label-danger',
				'title': '/dev/%s'.format(mi.name)
			}, labels[mi.status] || mi.status);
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
		 * literal "null" since _info has no uci value.  Start from the
		 * stored id; the id option's onchange handler refreshes the box
		 * while the user switches ports.  Do not look the id widget up
		 * by element id here: a modal closed without saving leaves its
		 * stale widget findable, which would show the discarded
		 * selection instead of the stored one */
		o.renderWidget = function(section_id) {
			let val = idOpt.cfgvalue(section_id);

			/* freshly added sections have no stored id: fall back to
			 * the dropdown's default (first) choice */
			if ((val == null || val == '') &&
			    Array.isArray(idOpt.keylist) && idOpt.keylist.length > 0)
				val = idOpt.keylist[0];

			return buildInfoBox(section_id, val);
		};

		/* surface mappings that did not take effect on the device */
		if (failedMappings.length > 0) {
			const box = E('ul', { 'style': 'margin:0.2em 0 0 1.2em; padding:0' });

			failedMappings.forEach(function(mi) {
				box.appendChild(E('li', {}, '/dev/%s -> %s: %s'.format(
					mi.name, mi.id || '-', mi.status)));
			});

			ui.addNotification(null,
				E('p', {}, [
					_('Some serial alias mappings are not active on the device:'),
					box
				]),
				'warning');
		}

		return m.render();
	}
});
