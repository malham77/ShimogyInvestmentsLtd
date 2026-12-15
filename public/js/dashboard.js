/* Client Portal Controller */
(function () {
  'use strict';

  var site = window.ShimogySite;
  var TOKEN_KEY = 'shimogy_member_token';
  var REFRESH_TOKEN_KEY = 'shimogy_member_refresh_token';
  var memoryToken = '';
  var memoryRefreshToken = '';
  var refreshInFlightPromise = null;
  var currentMember = null;
  var pieChartInstance = null;
  var barChartInstance = null;
  var savingsChartInstance = null;
  var obligationsChartInstance = null;
  var googleSignInRequested = false;
  var portalPollTimer = null;
  var clientChatMessages = [];
  var clientChatUnread = 0;
  var clientWs = null;
  var clientWsToken = '';
  var clientWsReconnectTimer = null;
  var clientWsAttempts = 0;
  var clientWsEverOpened = false;
  var clientTypingSent = false;
  var clientTypingIdleTimer = null;
  var clientRemoteTypingTimer = null;
  var clientChatFallbackPollTimer = null;
  var clientEditingMsgId = null;
  var clientRealtimeUnsub = null;
  var clientPollInFlight = false;
  var activeClientReceipt = null;

  function syncClientAlertControls() {
    var statusEl = document.getElementById('clientAlertStatusText');
    var enableBtn = document.getElementById('enableClientPushBtn');
    var testBtn = document.getElementById('testClientPushBtn');
    if (!statusEl || !window.ShimogyPWA || typeof window.ShimogyPWA.getStatus !== 'function') return;
    var st = window.ShimogyPWA.getStatus();
    if (!st.notificationSupported) {
      statusEl.textContent = 'In-app alerts are active while viewing the portal.';
      if (enableBtn) enableBtn.style.display = 'none';
      if (testBtn) testBtn.style.display = 'inline-flex';
      return;
    }
    if (st.notificationPermission === 'granted') {
      statusEl.textContent = 'Phone & device notifications are enabled for loan reminders, cycle updates & company news.';
      if (enableBtn) {
        enableBtn.textContent = 'Alerts Active';
        enableBtn.classList.remove('btn-primary');
        enableBtn.classList.add('btn-outline');
      }
      if (testBtn) testBtn.style.display = 'inline-flex';
    } else if (st.notificationPermission === 'denied') {
      statusEl.textContent = 'Browser notifications are blocked. Allow notifications in browser settings to get phone lock-screen alerts.';
      if (enableBtn) {
        enableBtn.textContent = 'Notifications Blocked';
        enableBtn.classList.remove('btn-primary');
        enableBtn.classList.add('btn-outline');
      }
      if (testBtn) testBtn.style.display = 'inline-flex';
    } else {
      statusEl.textContent = 'Tap Enable Phone Alerts to receive real-time loan repayment reminders & updates directly on your device.';
      if (enableBtn) {
        enableBtn.textContent = 'Enable Phone Alerts';
        enableBtn.classList.add('btn-primary');
        enableBtn.classList.remove('btn-outline');
      }
      if (testBtn) testBtn.style.display = 'inline-flex';
    }
  }

  function startPortalPolling() {
    if (portalPollTimer) return;
    portalPollTimer = setInterval(function () {
      if (document.visibilityState === 'visible' && getToken()) {
        loadMemberProfile();
      }
    }, 120000);
  }

  function stopPortalPolling() {
    if (portalPollTimer) {
      clearInterval(portalPollTimer);
      portalPollTimer = null;
    }
  }

  function getToken() {
    if (memoryToken) return memoryToken;
    try {
      memoryToken = localStorage.getItem(TOKEN_KEY) || '';
      return memoryToken;
    } catch (_e) {
      return '';
    }
  }

  function setToken(token) {
    memoryToken = token || '';
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (_e) {}
  }

  function getRefreshToken() {
    if (memoryRefreshToken) return memoryRefreshToken;
    try {
      memoryRefreshToken = localStorage.getItem(REFRESH_TOKEN_KEY) || '';
      return memoryRefreshToken;
    } catch (_e) {
      return '';
    }
  }

  function setRefreshToken(rt) {
    memoryRefreshToken = rt || '';
    try {
      if (rt) localStorage.setItem(REFRESH_TOKEN_KEY, rt);
      else localStorage.removeItem(REFRESH_TOKEN_KEY);
    } catch (_e) {}
  }

  function tryRefreshMemberSession() {
    if (refreshInFlightPromise) return refreshInFlightPromise;
    var rt = getRefreshToken();
    if (!rt) return Promise.resolve('');
    refreshInFlightPromise = site.apiFetch('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: getToken() ? ('Bearer ' + getToken()) : ''
      },
      body: JSON.stringify({ refresh_token: rt, accountType: 'member' })
    })
      .then(function (r) {
        if (!r.ok) return null;
        return r.json().catch(function () { return null; });
      })
      .then(function (data) {
        if (!data || !data.token) return '';
        setToken(data.token);
        if (data.refresh_token) setRefreshToken(data.refresh_token);
        return data.token;
      })
      .catch(function () {
        return '';
      })
      .finally(function () {
        refreshInFlightPromise = null;
      });
    return refreshInFlightPromise;
  }

  function statusClass(status) {
    var s = String(status || '').toLowerCase();
    if (s === 'available') return 'status-available';
    if (s === 'locked') return 'status-locked';
    if (s === 'active' || s === 'approved' || s === 'completed' || s === 'paid') return 'status-active';
    if (s === 'pending' || s === 'review' || s === 'exit_pending') return 'status-pending';
    return 'status-closed';
  }

  function formatCycleStatusLabel(status) {
    var s = String(status || 'active').toLowerCase();
    if (s === 'exit_pending') return 'Exit Pending';
    if (s === 'active') return 'Active';
    if (s === 'exited') return 'Exited';
    if (s === 'stopped') return 'Stopped';
    if (s === 'completed') return 'Completed';
    return status || 'Active';
  }

  function switchPortalSubtab(targetId) {
    var portal = document.getElementById('memberPortalSection');
    if (!portal) return;
    portal.querySelectorAll('.subtab-btn[data-subtab]').forEach(function (b) {
      var match = b.getAttribute('data-subtab') === targetId;
      b.classList.toggle('active', match);
      b.setAttribute('aria-selected', match ? 'true' : 'false');
    });
    portal.querySelectorAll('.subtab-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === targetId);
    });
    document.querySelectorAll('#clientQuickDrawer [data-drawer-subtab]').forEach(function (d) {
      d.classList.toggle('active', d.getAttribute('data-drawer-subtab') === targetId);
    });
    if (targetId === 'mem-tab-overview') {
      requestAnimationFrame(function () {
        if (pieChartInstance) pieChartInstance.resize();
        if (barChartInstance) barChartInstance.resize();
        if (savingsChartInstance) savingsChartInstance.resize();
        if (obligationsChartInstance) obligationsChartInstance.resize();
      });
    } else if (targetId === 'mem-tab-admin-chat') {
      loadClientSupportChat().then(function () {
        markClientChatRead();
      });
      var chatInp = document.getElementById('clientAdminChatInput');
      if (chatInp) setTimeout(function () { chatInp.focus(); }, 60);
    }
  }

  function initPortalSubtabs() {
    var portal = document.getElementById('memberPortalSection');
    if (!portal) return;
    portal.querySelectorAll('.subtab-btn[data-subtab]').forEach(function (btn) {
      if (btn.dataset.subtabBound) return;
      btn.dataset.subtabBound = '1';
      btn.addEventListener('click', function () {
        switchPortalSubtab(btn.getAttribute('data-subtab'));
      });
    });
  }

  function openClientDrawer() {
    var drawer = document.getElementById('clientQuickDrawer');
    var backdrop = document.getElementById('clientDrawerBackdrop');
    var toggle = document.getElementById('clientDrawerToggleBtn');
    if (!drawer || !backdrop) return;
    drawer.classList.add('open');
    backdrop.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    backdrop.setAttribute('aria-hidden', 'false');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    var closeBtn = document.getElementById('closeClientDrawerBtn');
    if (closeBtn) closeBtn.focus();
  }

  function closeClientDrawer() {
    var drawer = document.getElementById('clientQuickDrawer');
    var backdrop = document.getElementById('clientDrawerBackdrop');
    var toggle = document.getElementById('clientDrawerToggleBtn');
    if (drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
    }
    if (backdrop) {
      backdrop.classList.remove('open');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  function updateClientChatUnreadBadges(count) {
    clientChatUnread = Math.max(0, Number(count || 0));
    var subBadge = document.getElementById('memChatUnreadBadge');
    if (subBadge) subBadge.textContent = String(clientChatUnread);
    var drawerTopBadge = document.getElementById('drawerUnreadBadge');
    if (drawerTopBadge) {
      drawerTopBadge.textContent = clientChatUnread > 99 ? '99+' : String(clientChatUnread);
      drawerTopBadge.classList.toggle('has-unread', clientChatUnread > 0);
    }
    var drawerItemBadge = document.getElementById('drawerUnreadChatCount');
    if (drawerItemBadge) {
      drawerItemBadge.textContent = String(clientChatUnread);
      drawerItemBadge.classList.toggle('is-zero', clientChatUnread === 0);
    }
  }

  function isClientChatTabActive() {
    var panel = document.getElementById('mem-tab-admin-chat');
    return !!(panel && panel.classList.contains('active'));
  }

  function renderClientChatMessages() {
    var box = document.getElementById('clientAdminChatMessages');
    if (!box) return;
    if (!clientChatMessages.length) {
      box.innerHTML =
        '<div class="panel-card" style="margin:auto;max-width:440px;text-align:center;">' +
          '<h3 style="margin-bottom:6px;">Direct Support with SHIMOGY Admin</h3>' +
          '<p style="font-size:0.86rem;color:var(--text-muted);margin:0;">Send a message here anytime to speak directly with the SHIMOGY Managing Director / Administration Desk in real time.</p>' +
        '</div>';
      return;
    }
    box.innerHTML = clientChatMessages.map(function (msg) {
      var mine = String(msg.sender_type || '').toLowerCase() === 'member';
      var senderLabel = mine ? 'You' : (msg.sender_name || 'SHIMOGY Admin');
      var timeLabel = String(msg.created_at || '').replace('T', ' ').slice(11, 16) || 'Now';
      var isDeleted = Number(msg.is_deleted || 0) === 1;
      var isEdited = !isDeleted && Number(msg.is_edited || 0) === 1;
      var isEditing = !isDeleted && clientEditingMsgId && msg.id && String(clientEditingMsgId) === String(msg.id);
      var canEdit = mine && !isDeleted && !!msg.id && !msg._pending;
      var canDelete = mine && !isDeleted && !!msg.id && !msg._pending;
      var receiptTick = !isDeleted && mine ? (Number(msg.is_read_by_admin) ? ' · Read' : (msg._pending ? ' · Sending' : ' · Sent')) : '';

      var bodyHtml = '';
      if (isDeleted) {
        bodyHtml = '<div class="wa-msg-deleted">This message was deleted</div>';
      } else if (isEditing) {
        bodyHtml =
          '<form class="wa-inline-edit-form client-inline-edit-form" data-id="' + site.escapeHtml(msg.id) + '">' +
            '<input type="text" class="wa-inline-edit-input" maxlength="2000" required value="' + site.escapeHtml(msg.message || '') + '" />' +
            '<div class="wa-inline-edit-controls">' +
              '<button type="button" class="btn btn-outline btn-sm client-edit-cancel-btn">Cancel</button>' +
              '<button type="submit" class="btn btn-primary btn-sm">Save</button>' +
            '</div>' +
          '</form>';
      } else {
        bodyHtml = '<div>' + site.escapeHtml(msg.message || '') + '</div>';
      }

      var badgeHtml = isDeleted
        ? '<span class="wa-modified-badge">Modified · Deleted</span>'
        : (isEdited ? '<span class="wa-modified-badge">Modified · Edited</span>' : '');

      var actionsHtml = (canEdit || canDelete) && !isEditing
        ? '<div class="wa-msg-actions">' +
            (canEdit ? '<button type="button" class="wa-msg-action-btn client-chat-edit-btn" data-id="' + site.escapeHtml(msg.id) + '">Edit</button>' : '') +
            (canDelete ? '<button type="button" class="wa-msg-action-btn is-danger client-chat-delete-btn" data-id="' + site.escapeHtml(msg.id) + '">Delete</button>' : '') +
          '</div>'
        : '';

      return (
        '<div class="wa-msg-row ' + (mine ? 'mine' : '') + '">' +
          '<div class="wa-msg-bubble">' +
            '<div class="wa-msg-sender">' +
              '<span>' + site.escapeHtml(senderLabel) + '</span>' +
              (!mine ? '<span class="role-tag role-md_board" style="font-size:0.65rem;padding:1px 5px;">Admin</span>' : '') +
              badgeHtml +
            '</div>' +
            bodyHtml +
            '<div class="wa-msg-footer">' +
              actionsHtml +
              '<span class="font-mono-num">' + site.escapeHtml(timeLabel) + site.escapeHtml(receiptTick) + '</span>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    box.querySelectorAll('.client-chat-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        clientEditingMsgId = btn.getAttribute('data-id');
        renderClientChatMessages();
        var inp = box.querySelector('.client-inline-edit-form[data-id="' + clientEditingMsgId + '"] .wa-inline-edit-input');
        if (inp) {
          inp.focus();
          try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_e) {}
        }
      });
    });

    box.querySelectorAll('.client-edit-cancel-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        clientEditingMsgId = null;
        renderClientChatMessages();
      });
    });

    box.querySelectorAll('.client-inline-edit-form').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var token = getToken();
        if (!token) return;
        var mid = form.getAttribute('data-id');
        var inp = form.querySelector('.wa-inline-edit-input');
        var nextText = inp ? inp.value.trim() : '';
        if (!nextText) return;
        var saveBtn = form.querySelector('button[type="submit"]');
        if (saveBtn) saveBtn.disabled = true;
        site.apiFetch('/api/member/support-chat/' + encodeURIComponent(mid), {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
          },
          body: JSON.stringify({ message: nextText })
        })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
          .then(function (res) {
            if (!res.ok) throw new Error((res.data && res.data.error) || 'Could not update message');
            clientEditingMsgId = null;
            if (res.data && res.data.message) upsertClientChatMessage(res.data.message);
            renderClientChatMessages();
          })
          .catch(function (err) {
            if (saveBtn) saveBtn.disabled = false;
            var tel = document.getElementById('clientChatTypingIndicator');
            if (tel) tel.textContent = (err && err.message) || 'Could not update message.';
          });
      });
    });

    box.querySelectorAll('.client-chat-delete-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var token = getToken();
        if (!token) return;
        if (!btn.dataset.confirmed) {
          btn.dataset.confirmed = '1';
          btn.textContent = 'Confirm?';
          btn.classList.add('is-confirm');
          return;
        }
        var mid = btn.getAttribute('data-id');
        btn.disabled = true;
        btn.textContent = 'Deleting...';
        site.apiFetch('/api/member/support-chat/' + encodeURIComponent(mid), {
          method: 'DELETE',
          headers: { Authorization: 'Bearer ' + token }
        })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
          .then(function (res) {
            if (!res.ok) throw new Error((res.data && res.data.error) || 'Could not delete message');
            if (res.data && res.data.message) upsertClientChatMessage(res.data.message);
            renderClientChatMessages();
          })
          .catch(function (err) {
            btn.disabled = false;
            delete btn.dataset.confirmed;
            btn.textContent = 'Delete';
            btn.classList.remove('is-confirm');
            var tel = document.getElementById('clientChatTypingIndicator');
            if (tel) tel.textContent = (err && err.message) || 'Could not delete message.';
          });
      });
    });

    if (!clientEditingMsgId) {
      box.scrollTop = box.scrollHeight;
    }
  }

  function upsertClientChatMessage(msg) {
    if (!msg) return;
    var cid = String(msg.client_msg_id || '').trim();
    var idx = clientChatMessages.findIndex(function (m) {
      if (msg.id && m.id && String(m.id) === String(msg.id)) return true;
      if (cid && m.client_msg_id && String(m.client_msg_id) === cid) return true;
      return false;
    });
    if (idx !== -1) {
      clientChatMessages[idx] = msg;
    } else {
      clientChatMessages.push(msg);
    }
  }

  function markClientChatRead() {
    var token = getToken();
    if (!token) return Promise.resolve();
    updateClientChatUnreadBadges(0);
    return site.apiFetch('/api/member/support-chat/read', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token }
    }).catch(function () {});
  }

  function loadClientSupportChat() {
    var token = getToken();
    if (!token) return Promise.resolve();
    return site.apiFetch('/api/member/support-chat', {
      headers: { Authorization: 'Bearer ' + token }
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        clientChatMessages = Array.isArray(data.messages) ? data.messages : [];
        if (isClientChatTabActive()) {
          if (Number(data.unreadCount || 0) > 0) markClientChatRead();
          else updateClientChatUnreadBadges(0);
        } else {
          updateClientChatUnreadBadges(data.unreadCount || 0);
        }
        renderClientChatMessages();
      })
      .catch(function () {});
  }

  function showClientRemoteTyping(name) {
    var el = document.getElementById('clientChatTypingIndicator');
    if (!el) return;
    el.textContent = (name || 'SHIMOGY Admin') + ' is typing...';
    if (clientRemoteTypingTimer) clearTimeout(clientRemoteTypingTimer);
    clientRemoteTypingTimer = setTimeout(function () {
      var target = document.getElementById('clientChatTypingIndicator');
      if (target) target.textContent = '';
    }, 3500);
  }

  function sendClientTypingFrame(isTyping) {
    if (!clientWs || clientWs.readyState !== 1) return;
    try {
      clientWs.send(JSON.stringify({ type: 'support:chat:typing', isTyping: !!isTyping }));
    } catch (_e) {}
  }

  function disconnectClientWebSocket() {
    if (clientWsReconnectTimer) {
      clearTimeout(clientWsReconnectTimer);
      clientWsReconnectTimer = null;
    }
    if (clientChatFallbackPollTimer) {
      clearInterval(clientChatFallbackPollTimer);
      clientChatFallbackPollTimer = null;
    }
    if (typeof clientRealtimeUnsub === 'function') {
      try { clientRealtimeUnsub(); } catch (_e) {}
      clientRealtimeUnsub = null;
    }
    clientPollInFlight = false;
    clientWsToken = '';
    if (clientWs) {
      try {
        clientWs.onclose = null;
        clientWs.onerror = null;
        clientWs.onmessage = null;
        clientWs.close();
      } catch (_e) {}
      clientWs = null;
    }
  }

  function startClientFallbackChatPoll() {
    if (clientChatFallbackPollTimer) return;
    clientChatFallbackPollTimer = setInterval(function () {
      if (document.visibilityState === 'visible' && getToken() && isClientChatTabActive() && !clientPollInFlight && !clientEditingMsgId) {
        clientPollInFlight = true;
        Promise.resolve(loadClientSupportChat()).finally(function () { clientPollInFlight = false; });
      }
    }, 6000);
  }

  function connectClientWebSocket() {
    var token = getToken();
    if (!token || token.indexOf('cloud_') === 0 || window.location.protocol === 'file:' || window.__SHIMOGY_STATIC_HOST) {
      if (window.__SHIMOGY_STATIC_HOST && window.ShimogySupabase && typeof window.ShimogySupabase.subscribeRealtime === 'function') {
        if (typeof clientRealtimeUnsub === 'function') {
          try { clientRealtimeUnsub(); } catch (_e) {}
          clientRealtimeUnsub = null;
        }
        clientRealtimeUnsub = window.ShimogySupabase.subscribeRealtime(
          token,
          ['client_support_messages'],
          function () {
            if (getToken() && !clientEditingMsgId) loadClientSupportChat();
          }
        );
      }
      startClientFallbackChatPoll();
      return;
    }
    if (typeof window.WebSocket !== 'function') {
      startClientFallbackChatPoll();
      return;
    }
    if (clientWs && clientWsToken === token && (clientWs.readyState === 0 || clientWs.readyState === 1)) {
      return;
    }
    disconnectClientWebSocket();
    clientWsToken = token;
    var proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    var wsUrl = proto + window.location.host + '/ws?token=' + encodeURIComponent(token);
    try {
      var sock = new window.WebSocket(wsUrl);
      clientWs = sock;
      sock.onopen = function () {
        clientWsAttempts = 0;
        clientWsEverOpened = true;
      };
      sock.onmessage = function (ev) {
        var data = null;
        try { data = JSON.parse(ev.data); } catch (_e) { return; }
        if (!data || !data.type) return;
        if (data.type === 'ws:ready') {
          clientWsAttempts = 0;
          clientWsEverOpened = true;
          return;
        }
        if ((data.type === 'support:chat:message' || data.type === 'support:chat:updated' || data.type === 'support:chat:deleted') && data.message) {
          upsertClientChatMessage(data.message);
          renderClientChatMessages();
          var el = document.getElementById('clientChatTypingIndicator');
          if (el) el.textContent = '';
          if (data.type === 'support:chat:message' && String(data.message.sender_type || '') === 'admin') {
            if (isClientChatTabActive()) {
              markClientChatRead();
            } else {
              updateClientChatUnreadBadges(clientChatUnread + 1);
            }
          }
        } else if (data.type === 'support:chat:typing' && data.senderType === 'admin') {
          if (data.isTyping) {
            showClientRemoteTyping(data.name || 'SHIMOGY Admin');
          } else {
            var tel = document.getElementById('clientChatTypingIndicator');
            if (tel) tel.textContent = '';
          }
        } else if (data.type === 'support:chat:read' && data.by === 'admin') {
          clientChatMessages.forEach(function (m) {
            if (String(m.sender_type) === 'member') m.is_read_by_admin = 1;
          });
          renderClientChatMessages();
        }
      };
      sock.onclose = function () {
        if (clientWs === sock) clientWs = null;
        if (!getToken() || window.__SHIMOGY_STATIC_HOST) {
          startClientFallbackChatPoll();
          return;
        }
        clientWsAttempts += 1;
        if (!clientWsEverOpened && clientWsAttempts >= 2) {
          startClientFallbackChatPoll();
          return;
        }
        var waitMs = Math.min(15000, 2000 * clientWsAttempts);
        clientWsReconnectTimer = setTimeout(connectClientWebSocket, waitMs);
      };
      sock.onerror = function () {};
    } catch (_e) {
      startClientFallbackChatPoll();
    }
  }

  function renderMemberCharts(investments, savings, loans, cycles, displayBalance, totalInvested) {
    if (typeof window.Chart !== 'function') return;

    var pieCanvas = document.getElementById('memberPortfolioPie');
    var barCanvas = document.getElementById('memberPlansBar');
    var savCanvas = document.getElementById('memberSavingsDoughnut');
    var oblCanvas = document.getElementById('memberObligationsBar');
    if (!pieCanvas || !barCanvas) return;

    [pieChartInstance, barChartInstance, savingsChartInstance, obligationsChartInstance].forEach(function (ch) {
      if (ch && typeof ch.destroy === 'function') ch.destroy();
    });
    pieChartInstance = null;
    barChartInstance = null;
    savingsChartInstance = null;
    obligationsChartInstance = null;

    var isDark = document.documentElement.classList.contains('dark');
    var legendColor = isDark ? '#F1F5F9' : '#0A192F';
    var tickMuted = isDark ? '#CBD5E1' : '#475569';
    var gridColor = isDark ? 'rgba(148, 163, 184, 0.2)' : '#E2E8F0';
    var pieBorder = isDark ? '#0F1C33' : '#FFFFFF';

    var savingsTotal = savings.reduce(function (acc, s) { return acc + Number(s.balance || 0); }, 0);
    if (!savingsTotal && Number(displayBalance) > 0) savingsTotal = Number(displayBalance);
    var cycleTotal = cycles.reduce(function (acc, c) { return acc + Number(c.contribution || 0); }, 0);
    var loansTotal = loans.reduce(function (acc, l) { return acc + Number(l.amount || 0); }, 0);

    var hasData = totalInvested > 0 || savingsTotal > 0 || cycleTotal > 0 || loansTotal > 0;
    var pieLabels = hasData
      ? ['Invested Capital', 'Savings Accounts', 'Cycle Contributions', 'Recorded Loans']
      : ['No Active Balances Yet'];
    var pieValues = hasData
      ? [totalInvested, savingsTotal, cycleTotal, loansTotal]
      : [1];
    var pieColors = hasData
      ? ['#2563EB', '#10B981', '#0EA5E9', '#F59E0B']
      : [isDark ? '#334155' : '#CBD5E1'];

    pieChartInstance = new window.Chart(pieCanvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: pieLabels,
        datasets: [{
          data: pieValues,
          backgroundColor: pieColors,
          borderColor: pieBorder,
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              boxWidth: 12,
              padding: 14,
              color: legendColor,
              font: { family: 'Plus Jakarta Sans', size: 12, weight: '600' }
            }
          }
        }
      }
    });

    var barLabels = investments.length
      ? investments.map(function (inv) { return String(inv.plan_name || 'Plan').slice(0, 18); })
      : ['Invested', 'Savings', 'Cycles', 'Loans'];
    var barCapital = investments.length
      ? investments.map(function (inv) { return Number(inv.amount || 0); })
      : [totalInvested, savingsTotal, cycleTotal, loansTotal];
    var barReturns = investments.length
      ? investments.map(function (inv) { return Number(inv.expected_return || 0); })
      : [totalInvested, savingsTotal, cycleTotal, loansTotal];

    barChartInstance = new window.Chart(barCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: barLabels,
        datasets: investments.length
          ? [
              { label: 'Capital Committed (UGX)', data: barCapital, backgroundColor: '#2563EB', borderRadius: 6 },
              { label: 'Expected Payout (UGX)', data: barReturns, backgroundColor: '#0EA5E9', borderRadius: 6 }
            ]
          : [
              { label: 'Current Balance (UGX)', data: barCapital, backgroundColor: ['#2563EB', '#10B981', '#0EA5E9', '#F59E0B'], borderRadius: 6 }
            ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              boxWidth: 12,
              color: legendColor,
              font: { family: 'Plus Jakarta Sans', size: 12, weight: '600' }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { color: tickMuted, font: { size: 11 } },
            grid: { color: gridColor }
          },
          x: {
            ticks: { color: legendColor, font: { size: 11, weight: '600' } },
            grid: { display: false }
          }
        }
      }
    });

    if (savCanvas) {
      var availTotal = 0;
      var lockedTotal = 0;
      savings.forEach(function (sv) {
        var norm = site.normalizeSavingsStatus(sv.account_type, sv.status);
        if (String(norm).toLowerCase() === 'locked') lockedTotal += Number(sv.balance || 0);
        else availTotal += Number(sv.balance || 0);
      });
      var hasSav = availTotal > 0 || lockedTotal > 0;
      savingsChartInstance = new window.Chart(savCanvas.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: hasSav ? ['Available (Withdrawable)', 'Locked (Fixed Term)'] : ['No Savings Balance'],
          datasets: [{
            data: hasSav ? [availTotal, lockedTotal] : [1],
            backgroundColor: hasSav ? ['#10B981', '#F59E0B'] : [isDark ? '#334155' : '#CBD5E1'],
            borderColor: pieBorder,
            borderWidth: 2
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '62%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 12, padding: 14, color: legendColor, font: { family: 'Plus Jakarta Sans', size: 12, weight: '600' } }
            }
          }
        }
      });
    }

    if (oblCanvas) {
      var activeLoanAmt = loans.filter(function (l) {
        var st = String(l.status || 'active').toLowerCase();
        return st !== 'paid' && st !== 'settled' && st !== 'closed';
      }).reduce(function (acc, l) { return acc + Number(l.amount || 0); }, 0);
      var settledLoanAmt = loans.filter(function (l) {
        var st = String(l.status || '').toLowerCase();
        return st === 'paid' || st === 'settled' || st === 'closed';
      }).reduce(function (acc, l) { return acc + Number(l.amount || 0); }, 0);
      obligationsChartInstance = new window.Chart(oblCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: ['Active Loans', 'Settled Loans', 'Active Cycle Pool'],
          datasets: [{
            label: 'Commitment (UGX)',
            data: [activeLoanAmt, settledLoanAmt, cycleTotal],
            backgroundColor: ['#F59E0B', '#10B981', '#0EA5E9'],
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 12, color: legendColor, font: { family: 'Plus Jakarta Sans', size: 12, weight: '600' } }
            }
          },
          scales: {
            y: { beginAtZero: true, ticks: { color: tickMuted, font: { size: 11 } }, grid: { color: gridColor } },
            x: { ticks: { color: legendColor, font: { size: 11, weight: '600' } }, grid: { display: false } }
          }
        }
      });
    }
  }

  function renderMember(m) {
    currentMember = m;
    document.getElementById('memberLoginSection').style.display = 'none';
    var portalSec = document.getElementById('memberPortalSection');
    portalSec.style.display = 'block';
    document.getElementById('memberLogoutBtn').style.display = 'inline-flex';

    document.getElementById('portalWelcomeTitle').textContent = 'Welcome, ' + (m.name || 'Client');
    document.getElementById('portalMemberMeta').textContent =
      'Registered Phone: ' + (m.phone || '--') +
      (m.email ? ' · Email: ' + m.email : '') +
      (m.group_name ? ' · Primary Group: ' + m.group_name : '') +
      ' · Status: ' + String(m.status || 'active').toUpperCase();
    var drawerName = document.getElementById('drawerMemberName');
    var drawerMeta = document.getElementById('drawerMemberMeta');
    if (drawerName) drawerName.textContent = m.name || 'Client Portal';
    if (drawerMeta) drawerMeta.textContent = (m.phone || '') + (m.email ? ' · ' + m.email : '');

    var investments = m.investments || [];
    var savings = m.savings || [];
    var loans = m.loans || [];
    var cycles = m.cycles || [];
    var notifications = m.notifications || [];

    renderNotifications(notifications);

    var totalInvested = investments.reduce(function (acc, i) { return acc + Number(i.amount || 0); }, 0);
    if (!totalInvested && Number(m.total_invested) > 0) totalInvested = Number(m.total_invested);

    var savingsSum = savings.reduce(function (acc, s) { return acc + Number(s.balance || 0); }, 0);
    var displayBalance = Number(m.balance || 0) || savingsSum;

    document.getElementById('kpiTotalInvested').textContent = site.formatUGX(totalInvested);
    document.getElementById('kpiAccountBalance').textContent = site.formatUGX(displayBalance);
    document.getElementById('kpiActivePlans').textContent = String(investments.length);
    document.getElementById('kpiActiveLoans').textContent = String(loans.length);

    initPortalSubtabs();
    var cs = document.getElementById('memCountSavings');
    var ci = document.getElementById('memCountInv');
    var cl = document.getElementById('memCountLoans');
    var cr = document.getElementById('memCountReq');
    if (cs) cs.textContent = String(savings.length + (m.accounts || []).length);
    if (ci) ci.textContent = String(investments.length + cycles.length);
    if (cl) cl.textContent = String(loans.length);
    if (cr) cr.textContent = String((m.transaction_requests || []).length + (m.service_requests || []).length + (m.receipts || []).length);

    renderMemberCharts(investments, savings, loans, cycles, displayBalance, totalInvested);

    // Investments Table (Returns Date + Filter)
    renderMemberInvestmentsTable(investments);

    // Savings Table (Fixed -> Locked, Current -> Available)
    var savBody = document.getElementById('memberSavingsBody');
    if (!savings.length) {
      savBody.innerHTML = '<tr><td colspan="4">No savings accounts recorded yet.</td></tr>';
    } else {
      savBody.innerHTML = savings.map(function (sv) {
        var normStatus = site.normalizeSavingsStatus(sv.account_type, sv.status);
        return (
          '<tr>' +
            '<td><strong>' + site.escapeHtml(sv.account_type || 'Current Account') + '</strong></td>' +
            '<td class="tabular-nums">' + site.formatUGX(sv.balance) + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(sv.open_date || '--') + '</td>' +
            '<td><span class="status-text ' + statusClass(normStatus) + '">' + site.escapeHtml(normStatus) + '</span></td>' +
          '</tr>'
        );
      }).join('');
    }

    // Loans Table (Returning Date & Daily Countdown)
    var loanBody = document.getElementById('memberLoansBody');
    if (!loans.length) {
      loanBody.innerHTML = '<tr><td colspan="7">No loans on record for your account.</td></tr>';
    } else {
      loanBody.innerHTML = loans.map(function (ln) {
        var cd = site.computeLoanCountdown(ln);
        return (
          '<tr>' +
            '<td class="tabular-nums"><strong>' + site.formatUGX(ln.amount) + '</strong></td>' +
            '<td>' + site.escapeHtml(ln.purpose || 'Client Loan') + '</td>' +
            '<td>' + site.escapeHtml(ln.duration || '--') + '</td>' +
            '<td>' + site.escapeHtml(ln.interest_rate || '10%') + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(cd.returnDate || '--') + '</td>' +
            '<td><span class="countdown-text countdown-' + cd.tone + '">' + site.escapeHtml(cd.label) + '</span></td>' +
            '<td><span class="status-text ' + statusClass(ln.status) + '">' + site.escapeHtml(ln.status || 'pending') + '</span></td>' +
          '</tr>'
        );
      }).join('');
    }

    // Cycles Table (Shared Co-Clients + My Cycle Number + Exit Approval Flow)
    var cycBody = document.getElementById('memberCyclesBody');
    if (!cycles.length) {
      cycBody.innerHTML = '<tr><td colspan="8">You are not enrolled in any savings cycles yet.</td></tr>';
    } else {
      cycBody.innerHTML = cycles.map(function (cy) {
        var turnState = site.computeCycleTurnState(cy);
        var isClosed = turnState.status === 'exited' || turnState.status === 'stopped' || turnState.status === 'completed';
        var isExitPending = turnState.status === 'exit_pending';
        var actType = turnState.cycleType === 'custom' ? 'stop' : 'exit';
        var actLabel = turnState.cycleType === 'custom' ? 'Stop Cycle' : 'Exit Cycle';

        var coList = Array.isArray(cy.co_members) ? cy.co_members : [];
        var coHtml = coList.length
          ? '<div class="shared-clients-cell">' +
              '<span class="shared-clients-names">' + coList.map(function (n) { return site.escapeHtml(n); }).join(', ') + '</span>' +
              '<span class="shared-clients-meta">' + coList.length + ' other client' + (coList.length === 1 ? '' : 's') + '</span>' +
            '</div>'
          : '<span style="color:var(--text-muted);font-size:0.82rem;">No other clients yet</span>';

        var actionHtml;
        if (isClosed) {
          actionHtml = '<span style="color:var(--text-muted);font-size:0.8rem;">No action</span>';
        } else if (isExitPending) {
          actionHtml = '<span class="status-text status-pending" style="font-size:0.8rem;">Awaiting Admin Approval</span>';
        } else {
          actionHtml = '<button type="button" class="btn btn-danger btn-sm client-cycle-action-btn" data-id="' +
            site.escapeHtml(cy.id) +
            '" data-action="' +
            actType +
            '">' +
            actLabel +
          '</button>';
        }

        return (
          '<tr>' +
            '<td><strong>' + site.escapeHtml(cy.cycle_name) + '</strong><div style="font-size:0.75rem;color:var(--text-muted);">' + (turnState.cycleType === 'custom' ? 'Custom Cycle' : 'Public Cycle') + '</div></td>' +
            '<td>' + coHtml + '</td>' +
            '<td class="tabular-nums">' + site.formatUGX(cy.contribution) + '</td>' +
            '<td>' + site.escapeHtml(cy.payout_duration || 'Monthly') + '</td>' +
            '<td class="tabular-nums">' + site.escapeHtml(turnState.totalClients) + '</td>' +
            '<td><span class="cycle-turn-main">' + site.escapeHtml(turnState.label) + '</span><span class="cycle-turn-sub">' + site.escapeHtml(turnState.subLabel) + '</span></td>' +
            '<td><span class="status-text ' + statusClass(cy.status) + '">' + site.escapeHtml(formatCycleStatusLabel(cy.status)) + '</span></td>' +
            '<td>' + actionHtml + '</td>' +
          '</tr>'
        );
      }).join('');

      cycBody.querySelectorAll('.client-cycle-action-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var cid = btn.getAttribute('data-id');
          var act = btn.getAttribute('data-action');
          var fb = document.getElementById('memberCycleFeedback');
          if (!btn.dataset.confirmed) {
            btn.dataset.confirmed = '1';
            btn.textContent = act === 'stop' ? 'Confirm Stop?' : 'Request Exit?';
            setTimeout(function () {
              if (btn && btn.dataset) {
                delete btn.dataset.confirmed;
                btn.textContent = act === 'stop' ? 'Stop Cycle' : 'Exit Cycle';
              }
            }, 4000);
            return;
          }
          btn.disabled = true;
          site.apiFetch('/api/member/cycles/' + encodeURIComponent(cid) + '/action', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + getToken()
            },
            body: JSON.stringify({ action: act })
          })
            .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
            .then(function (res) {
              if (!res.ok) {
                if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(res.data.error || 'Unable to update cycle.') + '</div>';
                return;
              }
              if (fb) {
                var defaultMsg = act === 'stop'
                  ? 'Custom cycle updated.'
                  : 'Cycle exit request sent for admin approval.';
                fb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || defaultMsg) + '</div>';
              }
              loadMemberProfile();
            })
            .catch(function () {
              if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error updating cycle.</div>';
            })
            .finally(function () {
              btn.disabled = false;
            });
        });
      });
    }

    renderMemberV2(m);
    site.observeReveals(portalSec);
    syncClientAlertControls();
    startPortalPolling();
    connectClientWebSocket();
    loadClientSupportChat();
    if (window.ShimogyPWA) {
      if (typeof window.ShimogyPWA.processMemberSnapshot === 'function') {
        window.ShimogyPWA.processMemberSnapshot(m);
      }
      if (typeof window.ShimogyPWA.syncPushSubscription === 'function') {
        window.ShimogyPWA.syncPushSubscription();
      }
    }
  }

  function classifyClientReceiptServiceCheck(rec) {
    var sCode = String((rec && rec.service_code) || '').toUpperCase();
    var txType = String((rec && rec.transaction_type) || '').toUpperCase();
    var sName = String((rec && rec.service_name) || '').toLowerCase();
    if (sCode === '0203' || txType.indexOf('LOAN') !== -1 || sName.indexOf('loan') !== -1) return 'loan_repayment';
    if (sCode === '0202' || sName.indexOf('saving') !== -1 && sName.indexOf('cycle') === -1) return 'saving_deposit';
    if (sCode === '0201' || sName.indexOf('invest') !== -1) return 'investment_deposit';
    if (sCode === '0204' || sName.indexOf('cycle') !== -1) return 'cycle_contributions';
    return 'others';
  }

  function classifyClientReceiptPaymentMethod(rec) {
    var ch = String((rec && rec.channel) || '').toUpperCase();
    if (ch.indexOf('CASH') !== -1) return 'cash';
    if (ch.indexOf('BANK') !== -1) return 'bank';
    return 'momo';
  }

  function loadClientLogoDataUrlForPdf(cb) {
    var done = false;
    var finish = function (val) {
      if (done) return;
      done = true;
      cb(val || '');
    };
    try {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () {
        try {
          var c = document.createElement('canvas');
          c.width = img.naturalWidth || 240;
          c.height = img.naturalHeight || 240;
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0);
          finish(c.toDataURL('image/jpeg', 0.92));
        } catch (_e) { finish(''); }
      };
      img.onerror = function () { finish(''); };
      img.src = site.assetUrl('assets/shimogy/shimogy_app_logo.jpg');
      setTimeout(function () { finish(''); }, 1200);
    } catch (_err) { finish(''); }
  }

  function generateClientReceiptPdf(rec) {
    if (!rec) return;
    var jspdfNs = window.jspdf;
    if (!jspdfNs || typeof jspdfNs.jsPDF !== 'function') {
      return;
    }
    var holderName = rec.member_name || (currentMember && currentMember.name) || '--';
    var holderPhone = rec.member_phone || (currentMember && currentMember.phone) || '--';
    var holderAcc = rec.account_number || holderPhone || '--';
    var holderNid = rec.client_national_id || (currentMember && currentMember.national_id) || '--';
    var dateOnly = String(rec.issued_at || '').replace('T', ' ').slice(0, 10) || '--';
    var balText = rec.balance_after !== undefined && rec.balance_after !== null
      ? Number(rec.balance_after).toLocaleString('en-US')
      : (currentMember && currentMember.balance !== undefined ? Number(currentMember.balance).toLocaleString('en-US') : '--');
    var amtFmt = Number(rec.amount || 0).toLocaleString('en-US');
    var refVal = rec.payment_reference || '--';
    var txIdVal = rec.provider_tx_id || rec.receipt_number || '--';

    loadClientLogoDataUrlForPdf(function (logoDataUrl) {
      var doc = new jspdfNs.jsPDF({ unit: 'pt', format: 'a4' });
      var x = 44;
      var w = 507;
      var navy = [11, 25, 65];
      var red = [196, 30, 58];
      doc.setDrawColor(180, 192, 210);
      doc.setLineWidth(1);
      doc.rect(28, 28, 539, 760);

      if (logoDataUrl) {
        doc.addImage(logoDataUrl, 'JPEG', x, 42, 130, 95);
      } else {
        doc.setFillColor(navy[0], navy[1], navy[2]);
        doc.rect(x, 42, 130, 95, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.text('SHIMOGY', x + 28, 86);
        doc.setFontSize(8);
        doc.text('INVESTMENT GROUP', x + 22, 102);
      }

      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('+256752259416', 360, 62);
      doc.text('+256746788042', 360, 77);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('shimogygroup@gmail.com', 360, 94);
      doc.text('www.shimogygroup.com', 360, 110);
      doc.text('Kampala, Uganda', 360, 126);

      doc.setFillColor(navy[0], navy[1], navy[2]);
      doc.roundedRect(140, 152, 315, 26, 13, 13, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text('OFFICIAL RECEIPT', 297.5, 169, { align: 'center' });

      doc.setTextColor(15, 23, 42);
      var drawLineField = function (lbl, val, fx, fy, lineW) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.text(lbl, fx, fy);
        var lw = doc.getTextWidth(lbl) + 8;
        doc.setFont('helvetica', 'normal');
        doc.text(String(val || '--').slice(0, 62), fx + lw, fy);
        doc.setDrawColor(100, 116, 139);
        doc.line(fx + lw, fy + 3, fx + lineW, fy + 3);
      };

      drawLineField('RECEIPT NO.:', rec.receipt_number || '--', x, 208, 315);
      drawLineField('DATE:', dateOnly, x + 335, 208, 172);
      drawLineField('NAME:', holderName, x, 234, w);
      drawLineField('ACCOUNT NO.:', holderAcc, x, 260, w);
      drawLineField('CONTACTS:', holderPhone, x, 286, 280);
      drawLineField('ID NO.:', holderNid, x + 298, 286, 209);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text('SERVICE TYPE:', x, 316);
      var srvKey = classifyClientReceiptServiceCheck(rec);
      var srvOpts = [
        { key: 'saving_deposit', label: 'Saving Deposit' },
        { key: 'loan_repayment', label: 'Loan Repayment' },
        { key: 'investment_deposit', label: 'Investment Deposit' },
        { key: 'cycle_contributions', label: 'Cycle Contributions' },
        { key: 'others', label: 'Others' }
      ];
      var cy = 334;
      srvOpts.forEach(function (opt) {
        var checked = opt.key === srvKey;
        doc.setDrawColor(navy[0], navy[1], navy[2]);
        doc.rect(x + 6, cy - 8, 9, 9);
        if (checked) {
          doc.setFillColor(red[0], red[1], red[2]);
          doc.rect(x + 8, cy - 6, 5, 5, 'F');
        }
        doc.setFont('helvetica', checked ? 'bold' : 'normal');
        doc.setFontSize(9.5);
        doc.text(opt.label, x + 22, cy);
        cy += 16;
      });

      var ty = 424;
      var cols = [72, 165, 92, 92, 86];
      var hdrs = ['DATE', 'SERVICE / ACCOUNT NO.', 'AMOUNT (UGX)', 'BALANCE (UGX)', 'PAID BY'];
      doc.setFillColor(navy[0], navy[1], navy[2]);
      doc.rect(x, ty, w, 24, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      var cx = x;
      hdrs.forEach(function (h, i) {
        doc.text(h, cx + 6, ty + 15);
        cx += cols[i];
      });

      var rowY = ty + 24;
      var rowH = 24;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      for (var r = 0; r < 4; r++) {
        doc.setDrawColor(148, 163, 184);
        var rx = x;
        cols.forEach(function (cw) {
          doc.rect(rx, rowY, cw, rowH);
          rx += cw;
        });
        if (r === 0) {
          doc.text(dateOnly, x + 6, rowY + 15);
          doc.text(String((rec.service_name || rec.service_code || '') + ' / ' + holderAcc).slice(0, 30), x + cols[0] + 6, rowY + 15);
          doc.setFont('helvetica', 'bold');
          doc.text(amtFmt, x + cols[0] + cols[1] + 6, rowY + 15);
          doc.setFont('helvetica', 'normal');
          doc.text(balText, x + cols[0] + cols[1] + cols[2] + 6, rowY + 15);
          doc.text(String(holderName).slice(0, 16), x + cols[0] + cols[1] + cols[2] + cols[3] + 6, rowY + 15);
        }
        rowY += rowH;
      }

      doc.setFillColor(navy[0], navy[1], navy[2]);
      doc.rect(x, rowY, cols[0], rowH, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.text('TOTAL', x + 18, rowY + 15);
      doc.setTextColor(15, 23, 42);
      doc.setDrawColor(148, 163, 184);
      var tx2 = x + cols[0];
      for (var j = 1; j < cols.length; j++) {
        doc.rect(tx2, rowY, cols[j], rowH);
        tx2 += cols[j];
      }
      doc.text(amtFmt + ' UGX', x + cols[0] + cols[1] + 6, rowY + 15);
      doc.text(balText, x + cols[0] + cols[1] + cols[2] + 6, rowY + 15);
      doc.text(String(rec.status || 'ISSUED'), x + cols[0] + cols[1] + cols[2] + cols[3] + 6, rowY + 15);

      var fy2 = rowY + 52;
      drawLineField('REFERENCE NO.:', refVal, x, fy2, w);
      drawLineField('TRANSACTION ID:', txIdVal, x, fy2 + 26, w);

      var payKey = classifyClientReceiptPaymentMethod(rec);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text('PAYMENT METHOD:', x, fy2 + 58);
      var pmOpts = [
        { key: 'cash', label: 'Cash', px: x + 130 },
        { key: 'momo', label: 'Mobile Money', px: x + 230 },
        { key: 'bank', label: 'Bank', px: x + 370 }
      ];
      pmOpts.forEach(function (pm) {
        var checked = pm.key === payKey;
        doc.setDrawColor(navy[0], navy[1], navy[2]);
        doc.rect(pm.px, fy2 + 50, 9, 9);
        if (checked) {
          doc.setFillColor(red[0], red[1], red[2]);
          doc.rect(pm.px + 2, fy2 + 52, 5, 5, 'F');
        }
        doc.setFont('helvetica', checked ? 'bold' : 'normal');
        doc.text(pm.label, pm.px + 15, fy2 + 58);
      });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text('Verified & Issued By: ' + String(rec.issued_by_name || '--'), x, fy2 + 92);
      doc.text('Approved By: ' + String(rec.approved_by_name || 'Auto/Manager'), x + 280, fy2 + 92);
      doc.text('Saved as PDF — SHIMOGY Investment Group Ltd Digital Receipt', 297.5, 768, { align: 'center' });

      doc.save((rec.receipt_number || 'SHIMOGY-Receipt') + '.pdf');
    });
  }

  function openClientReceiptModal(rec) {
    var modal = document.getElementById('clientReceiptModal');
    var bodyEl = document.getElementById('clientReceiptBody');
    if (!modal || !bodyEl || !rec) return;
    activeClientReceipt = rec;
    var srvKey = classifyClientReceiptServiceCheck(rec);
    var payKey = classifyClientReceiptPaymentMethod(rec);
    var holderName = rec.member_name || (currentMember && currentMember.name) || '--';
    var holderPhone = rec.member_phone || (currentMember && currentMember.phone) || '--';
    var holderAcc = rec.account_number || holderPhone || '--';
    var holderNid = rec.client_national_id || (currentMember && currentMember.national_id) || '--';
    var dateOnly = String(rec.issued_at || '').replace('T', ' ').slice(0, 10) || '--';
    var balText = rec.balance_after !== undefined && rec.balance_after !== null
      ? Number(rec.balance_after).toLocaleString('en-US')
      : (currentMember && currentMember.balance !== undefined ? Number(currentMember.balance).toLocaleString('en-US') : '--');
    var amtFmt = Number(rec.amount || 0).toLocaleString('en-US');
    var refVal = rec.payment_reference || '--';
    var txIdVal = rec.provider_tx_id || rec.receipt_number || '--';
    var checkBox = function (checked, label) {
      return '<span class="receipt-check-item"><span class="receipt-chk-box' + (checked ? ' checked' : '') + '">' + (checked ? '&#10003;' : '') + '</span><span>' + label + '</span></span>';
    };

    bodyEl.innerHTML =
      '<div class="official-receipt-sheet">' +
        '<div class="receipt-top-brand">' +
          '<div class="receipt-brand-left">' +
            '<img src="' + site.escapeHtml(site.assetUrl('assets/shimogy/shimogy_app_logo.jpg')) + '" alt="SHIMOGY Investment Group Ltd" />' +
          '</div>' +
          '<div class="receipt-brand-contacts">' +
            '<strong>+256752259416</strong>' +
            '<strong>+256746788042</strong>' +
            '<div>shimogygroup@gmail.com</div>' +
            '<div>www.shimogygroup.com</div>' +
            '<div>Kampala, Uganda</div>' +
          '</div>' +
        '</div>' +
        '<div class="receipt-pill-banner">OFFICIAL RECEIPT</div>' +
        '<div class="receipt-line-row">' +
          '<div class="receipt-line-pair"><strong>RECEIPT NO.:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(rec.receipt_number || '--') + '</span></div>' +
          '<div class="receipt-line-pair"><strong>DATE:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(dateOnly) + '</span></div>' +
        '</div>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>NAME:</strong><span class="receipt-line-fill">' + site.escapeHtml(holderName) + '</span></div></div>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>ACCOUNT NO.:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(holderAcc) + '</span></div></div>' +
        '<div class="receipt-line-row">' +
          '<div class="receipt-line-pair"><strong>CONTACTS:</strong><span class="receipt-line-fill">' + site.escapeHtml(holderPhone) + '</span></div>' +
          '<div class="receipt-line-pair"><strong>ID NO.:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(holderNid) + '</span></div>' +
        '</div>' +
        '<div style="font-size:0.78rem;font-weight:800;margin-top:6px;">SERVICE TYPE:</div>' +
        '<div class="receipt-check-list">' +
          checkBox(srvKey === 'saving_deposit', 'Saving Deposit') +
          checkBox(srvKey === 'loan_repayment', 'Loan Repayment') +
          checkBox(srvKey === 'investment_deposit', 'Investment Deposit') +
          checkBox(srvKey === 'cycle_contributions', 'Cycle Contributions') +
          checkBox(srvKey === 'others', 'Others') +
        '</div>' +
        '<table class="receipt-items-table">' +
          '<thead><tr><th>DATE</th><th>SERVICE / ACCOUNT NO.</th><th>AMOUNT (UGX)</th><th>BALANCE (UGX)</th><th>PAID BY</th></tr></thead>' +
          '<tbody>' +
            '<tr>' +
              '<td class="font-mono-num">' + site.escapeHtml(dateOnly) + '</td>' +
              '<td>' + site.escapeHtml((rec.service_name || rec.service_code || '--') + ' / ' + holderAcc) + '</td>' +
              '<td class="font-mono-num"><strong>' + site.escapeHtml(amtFmt) + '</strong></td>' +
              '<td class="font-mono-num">' + site.escapeHtml(balText) + '</td>' +
              '<td>' + site.escapeHtml(holderName) + '</td>' +
            '</tr>' +
            '<tr class="receipt-total-row">' +
              '<td class="total-label-cell">TOTAL</td>' +
              '<td></td>' +
              '<td class="font-mono-num">' + site.escapeHtml(amtFmt) + ' UGX</td>' +
              '<td class="font-mono-num">' + site.escapeHtml(balText) + '</td>' +
              '<td>' + site.escapeHtml(rec.status || 'ISSUED') + '</td>' +
            '</tr>' +
          '</tbody>' +
        '</table>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>REFERENCE NO.:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(refVal) + '</span></div></div>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>TRANSACTION ID:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(txIdVal) + '</span></div></div>' +
        '<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:0.78rem;">' +
          '<strong>PAYMENT METHOD:</strong>' +
          checkBox(payKey === 'cash', 'Cash') +
          checkBox(payKey === 'momo', 'Mobile Money') +
          checkBox(payKey === 'bank', 'Bank') +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:10px;padding-top:8px;border-top:1px dashed #cbd5e1;font-size:0.76rem;color:#475569;">' +
          '<span><strong>VERIFIED &amp; ISSUED BY:</strong> ' + site.escapeHtml(rec.issued_by_name || '--') + '</span>' +
          '<span><strong>APPROVED BY:</strong> ' + site.escapeHtml(rec.approved_by_name || 'Auto/Manager') + '</span>' +
        '</div>' +
      '</div>';
    site.openModal(modal);
  }

  function renderMemberInvestmentsTable(investmentsList) {
    var invBody = document.getElementById('memberInvestmentsBody');
    var invMeta = document.getElementById('memInvMeta');
    if (!invBody) return;
    var q = ((document.getElementById('memInvSearch') && document.getElementById('memInvSearch').value) || '').trim().toLowerCase();
    var filtered = (investmentsList || []).filter(function (inv) {
      return !q || String(inv.plan_name || '').toLowerCase().indexOf(q) !== -1 || String(inv.status || '').toLowerCase().indexOf(q) !== -1;
    });
    if (invMeta) invMeta.textContent = filtered.length + ' record' + (filtered.length === 1 ? '' : 's');
    if (!filtered.length) {
      invBody.innerHTML = '<tr><td colspan="6">No matching investment plans found.</td></tr>';
      return;
    }
    invBody.innerHTML = filtered.map(function (inv) {
      var retDate = site.computeReturnsDate(inv);
      return (
        '<tr>' +
          '<td><strong>' + site.escapeHtml(inv.plan_name || 'Investment Plan') + '</strong></td>' +
          '<td class="tabular-nums">' + site.formatUGX(inv.amount) + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(inv.expected_return) + '</td>' +
          '<td>' + site.escapeHtml(inv.duration || '--') + '</td>' +
          '<td><span class="status-text ' + statusClass(inv.status) + '">' + site.escapeHtml(inv.status || 'active') + '</span></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(retDate || '--') + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function renderMemberRequestsTable(m) {
    var reqBody = document.getElementById('memberRequestsBody');
    var reqMeta = document.getElementById('memReqMeta');
    if (!reqBody) return;
    var q = ((document.getElementById('memReqSearch') && document.getElementById('memReqSearch').value) || '').trim().toLowerCase();
    var flt = (document.getElementById('memReqFilter') && document.getElementById('memReqFilter').value) || 'all';

    var txRows = (m.transaction_requests || []).map(function (t) {
      return {
        kind: 'withdrawals',
        code: t.request_code || ('REQ-' + t.id),
        category: t.transaction_type || 'WITHDRAWAL',
        summary: (t.proposed_channel || 'MOMO') + ' · ' + (t.proposed_beneficiary || '') + (t.purpose ? ' — ' + t.purpose : ''),
        amount: site.formatUGX(t.amount || 0),
        date: String(t.created_at || '').slice(0, 10) || '--',
        status: String(t.status || 'SUBMITTED')
      };
    });

    var srvRows = (m.service_requests || []).map(function (s) {
      var summaryTxt = s.title || s.details_json || 'Portal Service Request';
      try {
        var parsed = JSON.parse(s.details_json || '{}');
        if (parsed && (parsed.title || parsed.notes)) {
          summaryTxt = [parsed.title, parsed.notes].filter(Boolean).join(' — ');
        }
      } catch (_e) {}
      var amt = Number(s.amount || 0);
      return {
        kind: 'services',
        code: 'SRV-' + s.id,
        category: String(s.request_type || 'SERVICE').toUpperCase(),
        summary: summaryTxt,
        amount: amt > 0 ? site.formatUGX(amt) : '--',
        date: String(s.created_at || '').slice(0, 10) || '--',
        status: String(s.status || 'pending').toUpperCase()
      };
    });

    var combined = txRows.concat(srvRows).sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date));
    }).filter(function (row) {
      if (flt !== 'all' && row.kind !== flt) return false;
      if (!q) return true;
      return (row.code + ' ' + row.category + ' ' + row.summary + ' ' + row.status).toLowerCase().indexOf(q) !== -1;
    });

    if (reqMeta) reqMeta.textContent = combined.length + ' record' + (combined.length === 1 ? '' : 's');
    reqBody.innerHTML = combined.map(function (r) {
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(r.code) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.category) + '</td>' +
          '<td style="max-width:280px;overflow-wrap:anywhere;">' + site.escapeHtml(r.summary) + '</td>' +
          '<td class="tabular-nums">' + site.escapeHtml(r.amount) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.date) + '</td>' +
          '<td><span class="status-text ' + statusClass(r.status) + '">' + site.escapeHtml(r.status) + '</span></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="6">No portal withdrawals or service requests submitted yet.</td></tr>';
  }

  function renderMemberReceiptsTable(receipts) {
    var recBody = document.getElementById('memberReceiptsBody');
    var recMeta = document.getElementById('memRecMeta');
    if (!recBody) return;
    var q = ((document.getElementById('memRecSearch') && document.getElementById('memRecSearch').value) || '').trim().toLowerCase();
    var list = (receipts || []).filter(function (r) {
      if (!q) return true;
      return ((r.receipt_number || '') + ' ' + (r.service_name || '') + ' ' + (r.payment_reference || '') + ' ' + (r.channel || '')).toLowerCase().indexOf(q) !== -1;
    });
    if (recMeta) recMeta.textContent = list.length + ' receipt' + (list.length === 1 ? '' : 's');
    recBody.innerHTML = list.map(function (r, idx) {
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(r.receipt_number || '') + '</strong></td>' +
          '<td>' + site.escapeHtml(r.service_name || '') + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.transaction_type || '') + '</div></td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount || 0) + '</strong></td>' +
          '<td>' + site.escapeHtml((r.channel || '') + (r.payment_reference ? ' · ' + r.payment_reference : '')) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(String(r.issued_at || '').slice(0, 10) || '--') + '</td>' +
          '<td><button type="button" class="btn btn-outline btn-sm mem-view-receipt-btn" data-idx="' + idx + '">View / Save PDF</button></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="6">No official payment receipts issued yet.</td></tr>';

    recBody.querySelectorAll('.mem-view-receipt-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var rec = list[Number(btn.getAttribute('data-idx'))];
        if (rec) openClientReceiptModal(rec);
      });
    });
  }

  function renderMemberV2(m) {
    var accBody = document.getElementById('memberAccountsBody');
    var accounts = m.accounts || [];
    if (accBody) {
      accBody.innerHTML = accounts.map(function (a) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(a.account_number || '') + '</strong></td>' +
            '<td>' + site.escapeHtml(a.product_type || '') + '</td>' +
            '<td class="tabular-nums"><strong>' + site.formatUGX(a.balance || 0) + '</strong></td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(a.activated_at || '').slice(0, 10) || '--') + '</td>' +
            '<td><span class="status-badge ' + (String(a.status).toUpperCase() === 'ACTIVE' ? 'status-active' : 'status-pending') + '">' + site.escapeHtml(a.status || 'ACTIVE') + '</span></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="5">No SHIMOGY account numbers assigned yet. Use Request New Account to apply.</td></tr>';
    }

    var appsWrap = document.getElementById('memberAccountAppsWrap');
    var appsBody = document.getElementById('memberAccountAppsBody');
    var appRows = m.account_applications || [];
    if (appsWrap && appsBody) {
      if (!appRows.length) {
        appsWrap.style.display = 'none';
        appsBody.innerHTML = '';
      } else {
        appsWrap.style.display = 'block';
        appsBody.innerHTML = appRows.map(function (ap) {
          var stUp = String(ap.status || 'PENDING_MANAGER').toUpperCase();
          var stCls = stUp === 'ACTIVE' ? 'status-active' : (stUp === 'REJECTED' ? 'status-closed' : 'status-pending');
          return (
            '<tr>' +
              '<td class="font-mono-num"><strong>' + site.escapeHtml(ap.application_code || ('APP-' + ap.id)) + '</strong></td>' +
              '<td>' + site.escapeHtml(ap.product_type || 'Secure Savings') + '</td>' +
              '<td class="font-mono-num">' + site.escapeHtml(ap.generated_account_number || 'Pending Activation') + '</td>' +
              '<td class="font-mono-num">' + site.escapeHtml(String(ap.created_at || '').slice(0, 10) || '--') + '</td>' +
              '<td><span class="status-text ' + stCls + '">' + site.escapeHtml(stUp) + '</span>' +
                ((ap.review_feedback || ap.review_reason) ? '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(ap.review_feedback || ap.review_reason) + '</div>' : '') +
              '</td>' +
            '</tr>'
          );
        }).join('');
      }
    }

    renderMemberRequestsTable(m);
    renderMemberReceiptsTable(m.receipts || []);

    var cc = m.comm_consent || {};
    var chEl = document.getElementById('memPrefChannel');
    var smsEl = document.getElementById('memPrefSms');
    var waEl = document.getElementById('memPrefWa');
    var promoEl = document.getElementById('memPrefPromo');
    var optEl = document.getElementById('memPrefOptOut');
    if (chEl) chEl.value = cc.preferred_channel || 'SMS';
    if (smsEl) smsEl.checked = cc.sms_opt_in !== false;
    if (waEl) waEl.checked = !!cc.whatsapp_opt_in;
    if (promoEl) promoEl.checked = !!cc.promotional_opt_in;
    if (optEl) optEl.checked = !!cc.opted_out;
  }

  function renderNotifications(notifications) {
    var sec = document.getElementById('memberNotificationsSection');
    var listEl = document.getElementById('memberNotificationsList');
    var markAllBtn = document.getElementById('markAllNotifsReadBtn');
    if (!sec || !listEl) return;

    var unread = (notifications || []).filter(function (n) { return !Number(n.is_read); });
    if (!unread.length) {
      sec.style.display = 'none';
      listEl.innerHTML = '';
      if (markAllBtn) markAllBtn.style.display = 'none';
      return;
    }

    sec.style.display = 'block';
    if (markAllBtn) {
      markAllBtn.style.display = unread.length > 1 ? 'inline-flex' : 'none';
      markAllBtn.onclick = function () {
        markAllBtn.disabled = true;
        site.apiFetch('/api/member/notifications/read-all', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + getToken() }
        })
          .then(function () { loadMemberProfile(); })
          .finally(function () { markAllBtn.disabled = false; });
      };
    }

    listEl.innerHTML = unread.map(function (n) {
      return (
        '<div class="notif-item">' +
          '<div class="notif-body">' +
            '<div class="notif-title">' + site.escapeHtml(n.title || 'Cycle Notification') + '</div>' +
            '<div class="notif-message">' + site.escapeHtml(n.message || '') + '</div>' +
            '<div class="notif-meta">' + site.escapeHtml(String(n.created_at || '').slice(0, 16)) + '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-outline btn-sm dismiss-notif-btn" data-id="' + site.escapeHtml(n.id) + '">Dismiss</button>' +
        '</div>'
      );
    }).join('');

    listEl.querySelectorAll('.dismiss-notif-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var nid = btn.getAttribute('data-id');
        btn.disabled = true;
        site.apiFetch('/api/member/notifications/' + encodeURIComponent(nid) + '/read', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + getToken() }
        })
          .then(function () { loadMemberProfile(); })
          .catch(function () { btn.disabled = false; });
      });
    });
  }

  function showLogin() {
    stopPortalPolling();
    disconnectClientWebSocket();
    closeClientDrawer();
    clientChatMessages = [];
    updateClientChatUnreadBadges(0);
    currentMember = null;
    setToken('');
    setRefreshToken('');
    document.getElementById('memberLoginSection').style.display = 'block';
    document.getElementById('memberPortalSection').style.display = 'none';
    document.getElementById('memberLogoutBtn').style.display = 'none';
  }

  function loadMemberProfile(isInteractiveLogin, retriedRefresh) {
    var token = getToken();
    if (token && window.location.protocol !== 'file:' && token.indexOf('cloud_') === 0) {
      setToken('');
      setRefreshToken('');
      token = '';
    }
    if (!token) {
      showLogin();
      return;
    }
    site.apiFetch('/api/member/me', {
      headers: { Authorization: 'Bearer ' + token }
    })
      .then(function (r) {
        if (r.status === 401 && !retriedRefresh && getRefreshToken()) {
          return tryRefreshMemberSession().then(function (newTok) {
            if (newTok) {
              loadMemberProfile(isInteractiveLogin, true);
              return null;
            }
            var expErr = new Error('Session expired. Please sign in again.');
            expErr.status = 401;
            throw expErr;
          });
        }
        return r.text().then(function (txt) {
          var d = {};
          try { d = txt ? JSON.parse(txt) : {}; } catch (_e) { d = {}; }
          if (!r.ok) {
            var err = new Error(d.error || (r.status === 401 || r.status === 403 ? 'Session expired. Please sign in again.' : 'Unable to fetch client profile (' + r.status + ').'));
            err.status = r.status;
            throw err;
          }
          return d;
        });
      })
      .then(function (data) {
        if (!data) return;
        if (data && data.member) {
          renderMember(data.member);
        } else {
          var nfErr = new Error('Client profile response was empty.');
          nfErr.status = 404;
          throw nfErr;
        }
      })
      .catch(function (err) {
        var status = err && err.status;
        if (!isInteractiveLogin || status === 401 || status === 403) {
          showLogin();
        }
        if (isInteractiveLogin) {
          var fb = document.getElementById('memberLoginFeedback');
          if (fb) {
            fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Failed to load client portfolio data.') + '</div>';
          }
        }
      });
  }

  // Client Auth Mode Tabs (Sign In / Create Account / Check Status)
  function switchClientAuthTab(paneId) {
    var headingEl = document.getElementById('clientAuthHeading');
    var subEl = document.getElementById('clientAuthSubtitle');
    document.querySelectorAll('#memberLoginSection .subtab-btn[data-auth-tab]').forEach(function (b) {
      var active = b.getAttribute('data-auth-tab') === paneId;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('#memberLoginSection .client-auth-pane').forEach(function (p) {
      p.style.display = p.id === paneId ? 'block' : 'none';
    });
    if (headingEl && subEl) {
      if (paneId === 'authTabSignup') {
        headingEl.textContent = 'Create SHIMOGY Client Account';
        subEl.textContent = 'Submit your KYC details and suggested password for SHIMOGY Admin approval. Track your review feedback anytime.';
      } else if (paneId === 'authTabStatus') {
        headingEl.textContent = 'Check Signup Approval Status';
        subEl.textContent = 'Enter your registered phone number, email address, or APP code to see live Admin approval status and feedback.';
      } else {
        headingEl.textContent = 'Client Portal Sign In';
        subEl.textContent = 'Sign in with your approved SHIMOGY account, apply for a new client account for Admin review, or track your signup status.';
      }
    }
  }

  document.querySelectorAll('#memberLoginSection .subtab-btn[data-auth-tab]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchClientAuthTab(btn.getAttribute('data-auth-tab'));
    });
  });

  function renderPendingStatusCard(container, d) {
    if (!container || !d) return;
    var st = String(d.status || 'PENDING_MANAGER').toUpperCase();
    var isRejected = st === 'REJECTED';
    var boxClass = isRejected ? 'alert-error' : (st === 'ACTIVE' ? 'alert-success' : 'alert-info');
    var html = '<div class="alert-box ' + boxClass + '">';
    if (d.application_code) {
      html += '<div><strong>Ref: ' + site.escapeHtml(d.application_code) + '</strong> · Status: <strong>' + site.escapeHtml(st) + '</strong></div>';
    }
    html += '<div style="margin-top:4px;">' + site.escapeHtml(d.message || d.error || 'Application received.') + '</div>';
    if (d.feedback) {
      html += '<div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(15,23,42,0.12);"><strong>Admin Feedback:</strong> ' + site.escapeHtml(d.feedback) + '</div>';
    }
    var accNum = d.member_account_number || d.generated_account_number;
    if (accNum) {
      html += '<div style="margin-top:4px;"><strong>SHIMOGY Account #:</strong> <span class="font-mono-num">' + site.escapeHtml(accNum) + '</span></div>';
    }
    html += '</div>';
    container.innerHTML = html;
  }

  document.getElementById('memberLoginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var identifier = document.getElementById('memberPhoneInput').value.trim();
    var password = document.getElementById('memberPasswordInput').value;
    var fb = document.getElementById('memberLoginFeedback');
    fb.innerHTML = '';

    var payload = {
      phone: identifier,
      email: identifier.indexOf('@') !== -1 ? identifier.toLowerCase() : '',
      identifier: identifier,
      password: password
    };

    site.apiFetch('/api/member/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok) {
          if (res.data && res.data.pendingApproval) {
            renderPendingStatusCard(fb, res.data);
          } else {
            fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Invalid login credentials.') + '</div>';
          }
          return;
        }
        setToken(res.data.token);
        setRefreshToken(res.data.refresh_token || '');
        loadMemberProfile(true);
      })
      .catch(function () {
        fb.innerHTML = '<div class="alert-box alert-error">Network error. Please try again.</div>';
      });
  });

  // Client Self-Signup Submission (Routed to Admin Approval)
  var memberSignupForm = document.getElementById('memberSignupForm');
  if (memberSignupForm) {
    memberSignupForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fb = document.getElementById('memberSignupFeedback');
      if (fb) fb.innerHTML = '';
      var fullName = (document.getElementById('suFullName') && document.getElementById('suFullName').value || '').trim();
      var phone = (document.getElementById('suPhone') && document.getElementById('suPhone').value || '').trim();
      var email = (document.getElementById('suEmail') && document.getElementById('suEmail').value || '').trim();
      var location = (document.getElementById('suLocation') && document.getElementById('suLocation').value || '').trim();
      var productType = (document.getElementById('suProductType') && document.getElementById('suProductType').value) || 'Secure Savings';
      var nationalId = (document.getElementById('suNin') && document.getElementById('suNin').value || '').trim();
      var occupation = (document.getElementById('suOccupation') && document.getElementById('suOccupation').value || '').trim();
      var password = (document.getElementById('suPassword') && document.getElementById('suPassword').value) || '';
      var confirmPassword = (document.getElementById('suConfirmPassword') && document.getElementById('suConfirmPassword').value) || '';
      var termsOk = !!(document.getElementById('suTermsCheck') && document.getElementById('suTermsCheck').checked);

      if (password.length < 6) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Suggested password must be at least 6 characters.</div>';
        return;
      }
      if (password !== confirmPassword) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Passwords do not match. Please confirm your suggested password.</div>';
        return;
      }
      if (!termsOk) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Please confirm age 18+ and accept the SHIMOGY Terms &amp; Privacy Policy.</div>';
        return;
      }

      var submitBtn = document.getElementById('suSubmitBtn');
      if (submitBtn) submitBtn.disabled = true;

      site.apiFetch('/api/public/client-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName,
          phone: phone,
          email: email,
          location: location,
          product_type: productType,
          national_id: nationalId,
          occupation: occupation,
          password: password,
          confirm_password: confirmPassword,
          terms_accepted: true,
          age_confirmed: true
        })
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Could not submit client registration.') + '</div>';
            return;
          }
          var stInput = document.getElementById('stIdentInput');
          if (stInput && res.data && res.data.application_code) stInput.value = res.data.application_code;
          memberSignupForm.reset();
          if (fb) {
            fb.innerHTML =
              '<div class="alert-box alert-success">' +
                '<div><strong>Application Submitted: ' + site.escapeHtml((res.data && res.data.application_code) || '') + '</strong></div>' +
                '<div style="margin-top:4px;">' + site.escapeHtml((res.data && res.data.message) || 'Your registration was sent to SHIMOGY Admin for approval. You will be able to sign in with your chosen password once approved.') + '</div>' +
              '</div>';
          }
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error submitting registration.</div>';
        })
        .finally(function () {
          if (submitBtn) submitBtn.disabled = false;
        });
    });
  }

  // Google Sign Up (Requires contact phone & location + Admin Approval)
  var googleMemberSignupBtn = document.getElementById('googleMemberSignupBtn');
  if (googleMemberSignupBtn) {
    googleMemberSignupBtn.addEventListener('click', function () {
      var fb = document.getElementById('memberSignupFeedback');
      if (fb) fb.innerHTML = '';
      var phone = (document.getElementById('suPhone') && document.getElementById('suPhone').value || '').trim();
      var location = (document.getElementById('suLocation') && document.getElementById('suLocation').value || '').trim();
      var fullName = (document.getElementById('suFullName') && document.getElementById('suFullName').value || '').trim();
      var productType = (document.getElementById('suProductType') && document.getElementById('suProductType').value) || 'Secure Savings';
      var nationalId = (document.getElementById('suNin') && document.getElementById('suNin').value || '').trim();
      var occupation = (document.getElementById('suOccupation') && document.getElementById('suOccupation').value || '').trim();
      var termsOk = !!(document.getElementById('suTermsCheck') && document.getElementById('suTermsCheck').checked);

      if (!phone || phone.replace(/\D/g, '').length < 9 || location.length < 2) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Enter your Phone Number and Residential Location above before continuing with Google Sign Up.</div>';
        return;
      }
      if (!termsOk) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Please tick the Terms &amp; Age 18+ confirmation checkbox above first.</div>';
        return;
      }
      if (!window.ShimogyCloud || typeof window.ShimogyCloud.signInMemberWithGoogle !== 'function') {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Google Sign-Up requires online Cloud Auth. Please submit the registration form above instead.</div>';
        return;
      }
      googleMemberSignupBtn.disabled = true;
      window.ShimogyCloud.signInMemberWithGoogle()
        .then(function (gRes) {
          if (!gRes || !gRes.idToken) {
            throw new Error('Could not obtain Google verification token.');
          }
          return site.apiFetch('/api/member/google-signup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              idToken: gRes.idToken,
              full_name: fullName,
              phone: phone,
              location: location,
              product_type: productType,
              national_id: nationalId,
              occupation: occupation,
              terms_accepted: true,
              age_confirmed: true
            })
          }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; });
          });
        })
        .then(function (res) {
          if (res.ok && res.data && res.data.alreadyActive && res.data.token) {
            setToken(res.data.token);
            if (res.data.member) renderMember(res.data.member);
            else loadMemberProfile(true);
            return;
          }
          if (!res.ok) {
            if (res.data && res.data.pendingApproval) {
              renderPendingStatusCard(fb, res.data);
            } else {
              if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Google Sign-Up did not complete.') + '</div>';
            }
            return;
          }
          if (fb) {
            fb.innerHTML =
              '<div class="alert-box alert-success">' +
                '<div><strong>Google Signup Submitted: ' + site.escapeHtml((res.data && res.data.application_code) || '') + '</strong></div>' +
                '<div style="margin-top:4px;">' + site.escapeHtml((res.data && res.data.message) || 'Submitted to SHIMOGY Admin for approval.') + '</div>' +
              '</div>';
          }
        })
        .catch(function (err) {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Google Sign-Up failed.') + '</div>';
        })
        .finally(function () {
          googleMemberSignupBtn.disabled = false;
        });
    });
  }

  // Application Status Check Form
  var signupStatusForm = document.getElementById('signupStatusForm');
  if (signupStatusForm) {
    signupStatusForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var ident = (document.getElementById('stIdentInput') && document.getElementById('stIdentInput').value || '').trim();
      var fb = document.getElementById('signupStatusFeedback');
      if (fb) fb.innerHTML = '';
      if (!ident) return;
      var btn = document.getElementById('stCheckBtn');
      if (btn) btn.disabled = true;

      site.apiFetch('/api/public/signup-status?identifier=' + encodeURIComponent(ident))
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'No matching registration found.') + '</div>';
            return;
          }
          var statusPayload = (res.data && res.data.application)
            ? Object.assign({}, res.data.application, { message: res.data.message || res.data.application.message })
            : res.data;
          renderPendingStatusCard(fb, statusPayload);
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error checking signup status.</div>';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
        });
    });
  }

  var memForgotModal = document.getElementById('memberForgotPasswordModal');
  var openMemForgotBtn = document.getElementById('openMemberForgotPassBtn');
  var closeMemForgotBtn = document.getElementById('closeMemForgotPassModalBtn');
  var cancelMemForgotBtn = document.getElementById('cancelMemForgotPassModalBtn');
  if (openMemForgotBtn && memForgotModal) {
    openMemForgotBtn.addEventListener('click', function () {
      var curIdent = document.getElementById('memberPhoneInput') ? document.getElementById('memberPhoneInput').value.trim() : '';
      var idIn = document.getElementById('memForgotPhoneOrEmail');
      if (idIn && curIdent) idIn.value = curIdent;
      var codeIn = document.getElementById('memResetCodeInput');
      var p1In = document.getElementById('memResetNewPass');
      var p2In = document.getElementById('memResetConfirmPass');
      var fbIn = document.getElementById('memForgotPassFeedback');
      if (codeIn) codeIn.value = '';
      if (p1In) p1In.value = '';
      if (p2In) p2In.value = '';
      if (fbIn) fbIn.innerHTML = '';
      site.openModal(memForgotModal);
    });
  }
  if (closeMemForgotBtn && memForgotModal) closeMemForgotBtn.addEventListener('click', function () { site.closeModal(memForgotModal); });
  if (cancelMemForgotBtn && memForgotModal) cancelMemForgotBtn.addEventListener('click', function () { site.closeModal(memForgotModal); });

  var memReqCodeBtn = document.getElementById('memReqResetCodeBtn');
  if (memReqCodeBtn) {
    memReqCodeBtn.addEventListener('click', function () {
      var identEl = document.getElementById('memForgotPhoneOrEmail');
      var fbEl = document.getElementById('memForgotPassFeedback');
      var ident = identEl ? identEl.value.trim() : '';
      if (!ident) {
        if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">Enter your registered phone number or email first.</div>';
        return;
      }
      memReqCodeBtn.disabled = true;
      if (fbEl) fbEl.innerHTML = '';
      site.apiFetch('/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountType: 'member', identifier: ident })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Could not process recovery code request.') + '</div>';
            return;
          }
          if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Recovery code request processed.') + '</div>';
        })
        .catch(function (err) {
          if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Network error requesting reset code.') + '</div>';
        })
        .finally(function () { memReqCodeBtn.disabled = false; });
    });
  }

  var memForgotForm = document.getElementById('memberForgotPasswordForm');
  if (memForgotForm) {
    memForgotForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var ident = (document.getElementById('memForgotPhoneOrEmail') && document.getElementById('memForgotPhoneOrEmail').value || '').trim();
      var code = (document.getElementById('memResetCodeInput') && document.getElementById('memResetCodeInput').value || '').trim();
      var p1 = (document.getElementById('memResetNewPass') && document.getElementById('memResetNewPass').value) || '';
      var p2 = (document.getElementById('memResetConfirmPass') && document.getElementById('memResetConfirmPass').value) || '';
      var fbEl = document.getElementById('memForgotPassFeedback');
      if (fbEl) fbEl.innerHTML = '';
      if (p1.length < 4) {
        if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">New client password must be at least 4 characters.</div>';
        return;
      }
      if (p1 !== p2) {
        if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">Passwords do not match.</div>';
        return;
      }
      site.apiFetch('/api/auth/confirm-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountType: 'member', identifier: ident, code: code, newPassword: p1 })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Password reset failed.') + '</div>';
            return;
          }
          var loginIdentEl = document.getElementById('memberPhoneInput');
          if (loginIdentEl && ident) loginIdentEl.value = ident;
          site.closeModal(memForgotModal);
          var loginFb = document.getElementById('memberLoginFeedback');
          if (loginFb) loginFb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Password reset successfully. Sign in with your new password.') + '</div>';
        })
        .catch(function (err) {
          if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Network error resetting password.') + '</div>';
        });
    });
  }

  function exchangeMemberGoogleToken(idToken) {
    return site.apiFetch('/api/member/google-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: idToken })
    }).then(function (r) {
      return r.text().then(function (txt) {
        var d = {};
        try { d = txt ? JSON.parse(txt) : {}; } catch (_e) { d = {}; }
        if (!r.ok) {
          throw new Error(d.error || 'No SHIMOGY client account matches this Google email.');
        }
        return d;
      });
    });
  }

  var googleMemberBtn = document.getElementById('googleMemberLoginBtn');
  if (googleMemberBtn) {
    googleMemberBtn.addEventListener('click', function () {
      var fb = document.getElementById('memberLoginFeedback');
      fb.innerHTML = '';
      if (!window.ShimogyCloud || typeof window.ShimogyCloud.signInMemberWithGoogle !== 'function') {
        fb.innerHTML = '<div class="alert-box alert-error">Cloud Google Sign-In is unavailable offline. Please use your phone number and password.</div>';
        return;
      }
      googleMemberBtn.disabled = true;
      googleSignInRequested = true;
      window.ShimogyCloud.signInMemberWithGoogle()
        .then(function (res) {
          if (window.location.protocol !== 'file:' && res && res.idToken) {
            return exchangeMemberGoogleToken(res.idToken).then(function (pgRes) {
              setToken(pgRes.token);
              setRefreshToken(pgRes.refresh_token || '');
              if (pgRes.member) renderMember(pgRes.member);
              else loadMemberProfile();
            });
          }
          setToken(res.token);
          setRefreshToken('');
          if (res.member) renderMember(res.member);
          else loadMemberProfile();
        })
        .catch(function (err) {
          fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Google Sign-In did not complete.') + '</div>';
        })
        .finally(function () {
          googleMemberBtn.disabled = false;
        });
    });
  }

  function handleSignOutToMainSite() {
    stopPortalPolling();
    disconnectClientWebSocket();
    closeClientDrawer();
    var token = getToken();
    setToken('');
    setRefreshToken('');
    var finish = function () {
      window.location.href = 'index.html';
    };
    var ops = [];
    if (token) {
      ops.push(site.apiFetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(function () {}));
    }
    if (window.ShimogyCloud && typeof window.ShimogyCloud.signOutCloud === 'function') {
      ops.push(window.ShimogyCloud.signOutCloud().catch(function () {}));
    }
    Promise.all(ops).then(finish, finish);
  }

  document.getElementById('memberLogoutBtn').addEventListener('click', handleSignOutToMainSite);
  var portalSignOutBtn = document.getElementById('portalSignOutBtn');
  if (portalSignOutBtn) {
    portalSignOutBtn.addEventListener('click', handleSignOutToMainSite);
  }

  document.getElementById('refreshPortalBtn').addEventListener('click', loadMemberProfile);

  var enableClientPushBtn = document.getElementById('enableClientPushBtn');
  if (enableClientPushBtn) {
    enableClientPushBtn.addEventListener('click', function () {
      if (!window.ShimogyPWA || typeof window.ShimogyPWA.enableNotifications !== 'function') return;
      enableClientPushBtn.disabled = true;
      window.ShimogyPWA.enableNotifications()
        .then(function () {
          syncClientAlertControls();
        })
        .finally(function () {
          enableClientPushBtn.disabled = false;
        });
    });
  }

  var testClientPushBtn = document.getElementById('testClientPushBtn');
  if (testClientPushBtn) {
    testClientPushBtn.addEventListener('click', function () {
      var token = getToken();
      testClientPushBtn.disabled = true;
      var runLocalFallback = function () {
        if (window.ShimogyPWA && typeof window.ShimogyPWA.notifyLive === 'function') {
          window.ShimogyPWA.notifyLive(
            'SHIMOGY Alert Test',
            'Real-time notifications and loan repayment reminders are active on this device.',
            './dashboard.html',
            'test-' + Date.now(),
            'View'
          );
        }
      };
      if (token && token.indexOf('cloud_') !== 0 && window.location.protocol !== 'file:') {
        site.apiFetch('/api/member/pwa-test', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token }
        })
          .then(function (r) { return r.json().catch(function () { return {}; }); })
          .then(function (d) {
            if (!d || !d.sent) runLocalFallback();
            else if (window.ShimogyPWA) window.ShimogyPWA.notifyLive('Push Sent to Registered Devices', 'Check your notification tray for the live push alert.', './dashboard.html', 'push-ok-' + Date.now(), 'OK');
          })
          .catch(runLocalFallback)
          .finally(function () { testClientPushBtn.disabled = false; });
      } else {
        runLocalFallback();
        testClientPushBtn.disabled = false;
      }
    });
  }

  window.addEventListener('shimogy:notif-permission', syncClientAlertControls);

  // Modals
  var passModal = document.getElementById('changePassModal');
  var delModal = document.getElementById('memberDelModal');

  document.getElementById('openChangePassBtn').addEventListener('click', function () {
    document.getElementById('changePassFeedback').innerHTML = '';
    site.openModal(passModal);
  });
  document.getElementById('closeChangePassModal').addEventListener('click', function () { site.closeModal(passModal); });

  document.getElementById('openMemberDelBtn').addEventListener('click', function () {
    document.getElementById('memDelFeedback').innerHTML = '';
    site.openModal(delModal);
  });
  document.getElementById('closeMemberDelModal').addEventListener('click', function () { site.closeModal(delModal); });

  document.getElementById('memberChangePassForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var currentPassword = document.getElementById('curMemberPass').value;
    var newPassword = document.getElementById('newMemberPass').value;
    var fb = document.getElementById('changePassFeedback');

    if (getToken().indexOf('cloud_') === 0) {
      fb.innerHTML = '<div class="alert-box alert-info">Cloud portal passwords are managed centrally by our Kampala Operations Team (+256 752 259 416) or through your linked Google account security settings.</div>';
      return;
    }

    var submitBtn = this.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    site.apiFetch('/api/member/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + getToken()
      },
      body: JSON.stringify({ currentPassword: currentPassword, newPassword: newPassword })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok) {
          fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Could not update password.') + '</div>';
          return;
        }
        fb.innerHTML = '<div class="alert-box alert-success">Password updated successfully. You can sign in using your updated password next time.</div>';
        document.getElementById('memberChangePassForm').reset();
        loadMemberProfile();
      })
      .catch(function () {
        fb.innerHTML = '<div class="alert-box alert-error">Network error. Please try again.</div>';
      })
      .finally(function () {
        if (submitBtn) submitBtn.disabled = false;
      });
  });

  document.getElementById('memberDelForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!currentMember) return;
    var reason = document.getElementById('memDelReason').value.trim();
    var fb = document.getElementById('memDelFeedback');

    site.apiFetch('/api/deletion-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: currentMember.name,
        phone: currentMember.phone,
        email: currentMember.email || '',
        reason: reason || 'Requested from Client Portal'
      })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok) {
          fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(res.data.error || 'Could not submit request.') + '</div>';
          return;
        }
        fb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml(res.data.message) + '</div>';
        document.getElementById('memberDelForm').reset();
      })
      .catch(function () {
        fb.innerHTML = '<div class="alert-box alert-error">Network error.</div>';
      });
  });

  window.addEventListener('shimogy:theme-change', function () {
    if (!currentMember) return;
    var investments = currentMember.investments || [];
    var savings = currentMember.savings || [];
    var loans = currentMember.loans || [];
    var cycles = currentMember.cycles || [];
    var totalInvested = investments.reduce(function (acc, i) { return acc + Number(i.amount || 0); }, 0);
    if (!totalInvested && Number(currentMember.total_invested) > 0) totalInvested = Number(currentMember.total_invested);
    var savingsSum = savings.reduce(function (acc, s) { return acc + Number(s.balance || 0); }, 0);
    var displayBalance = Number(currentMember.balance || 0) || savingsSum;
    renderMemberCharts(investments, savings, loans, cycles, displayBalance, totalInvested);
  });

  window.addEventListener('shimogy:cloud-auth', function (e) {
    var detail = (e && e.detail) || {};
    var curToken = getToken();
    if (googleSignInRequested && detail.user && !detail.isAdmin && (!curToken || curToken.indexOf('cloud_') === 0) && window.ShimogyCloud) {
      if (window.location.protocol !== 'file:' && typeof window.ShimogyCloud.getIdToken === 'function') {
        window.ShimogyCloud.getIdToken()
          .then(function (idToken) { return idToken ? exchangeMemberGoogleToken(idToken) : null; })
          .then(function (pgRes) {
            if (pgRes && pgRes.token) {
              setToken(pgRes.token);
              if (pgRes.member) renderMember(pgRes.member);
              else loadMemberProfile();
            }
          })
          .catch(function () {});
        return;
      }
      if (window.location.protocol === 'file:' && typeof window.ShimogyCloud.fetchMemberSessionFromCloud === 'function') {
        var cloudToken = 'cloud_mem_uid_' + detail.user.uid;
        window.ShimogyCloud.fetchMemberSessionFromCloud(cloudToken).then(function (res) {
          if (res && res.member) {
            setToken(cloudToken);
            renderMember(res.member);
          }
        }).catch(function () {});
      }
    }
  });

  // Hydrate updates list
  site.fetchSiteData().then(function (data) {
    var listEl = document.getElementById('portalUpdatesList');
    var updates = (data && data.updates) || [];
    if (!updates.length) {
      listEl.innerHTML = '<li>No recent company updates posted.</li>';
      return;
    }
    listEl.innerHTML = updates.slice(0, 4).map(function (u) {
      return '<li><strong>' + site.escapeHtml(u.title) + '</strong> (' + site.escapeHtml(u.published_date) + ') — ' + site.escapeHtml(u.excerpt) + '</li>';
    }).join('');
  });

  // Client Receipt Modal & Communication Preferences Bindings
  var closeClientRecBtn = document.getElementById('closeClientReceiptModal');
  if (closeClientRecBtn) {
    closeClientRecBtn.addEventListener('click', function () {
      site.closeModal(document.getElementById('clientReceiptModal'));
    });
  }
  var saveClientPdfBtn = document.getElementById('saveClientReceiptPdfBtn');
  if (saveClientPdfBtn) {
    saveClientPdfBtn.addEventListener('click', function () {
      if (activeClientReceipt) generateClientReceiptPdf(activeClientReceipt);
    });
  }

  var commPrefForm = document.getElementById('memberCommPrefForm');
  if (commPrefForm) {
    commPrefForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fb = document.getElementById('memberCommPrefFeedback');
      if (fb) fb.innerHTML = '';
      var token = getToken();
      if (!token) return;
      site.apiFetch('/api/member/preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({
          preferred_channel: (document.getElementById('memPrefChannel') && document.getElementById('memPrefChannel').value) || 'SMS',
          sms_opt_in: !!(document.getElementById('memPrefSms') && document.getElementById('memPrefSms').checked),
          whatsapp_opt_in: !!(document.getElementById('memPrefWa') && document.getElementById('memPrefWa').checked),
          promotional_opt_in: !!(document.getElementById('memPrefPromo') && document.getElementById('memPrefPromo').checked),
          opted_out: !!(document.getElementById('memPrefOptOut') && document.getElementById('memPrefOptOut').checked)
        })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Could not update preferences.') + '</div>';
            return;
          }
          if (fb) fb.innerHTML = '<div class="alert-box alert-success">SMS and WhatsApp communication preferences updated.</div>';
          loadMemberProfile();
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error saving communication preferences.</div>';
        });
    });
  }

  // Deposit Funds, Withdraw Savings, New Account & Service Request Modals
  var depositModal = document.getElementById('depositModal');
  var withdrawModal = document.getElementById('withdrawModal');
  var memberServiceModal = document.getElementById('memberServiceModal');
  var openAccountModal = document.getElementById('openAccountModal');

  function populateDepositAccountSelect() {
    var sel = document.getElementById('dpAccountSelect');
    if (!sel || !currentMember) return;
    var accList = currentMember.accounts || [];
    if (!accList.length) {
      sel.innerHTML = '<option value="">Primary Client Balance (' + site.formatUGX(currentMember.balance || 0) + ')</option>';
      return;
    }
    sel.innerHTML = accList.map(function (a) {
      return '<option value="' + site.escapeHtml(a.id) + '">' +
        site.escapeHtml((a.account_number || 'SIG-ACC') + ' · ' + (a.product_type || 'Savings') + ' (' + site.formatUGX(a.balance || 0) + ')') +
      '</option>';
    }).join('');
  }

  function syncDepositChannelFields() {
    var chanEl = document.getElementById('dpChannelSelect');
    var chan = String((chanEl && chanEl.value) || 'MOMO').toUpperCase();
    var momoWrap = document.getElementById('dpMomoPhoneWrap');
    var momoIn = document.getElementById('dpMomoPhoneInput');
    var bankWrap = document.getElementById('dpBankAccWrap');
    var bankIn = document.getElementById('dpBankAccInput');
    var airtelCard = document.getElementById('dpDestAirtelCard');
    var stanbicCard = document.getElementById('dpDestStanbicCard');
    if (momoWrap) momoWrap.style.display = chan === 'MOMO' ? 'block' : 'none';
    if (momoIn) {
      momoIn.required = chan === 'MOMO';
      if (chan === 'MOMO' && !momoIn.value && currentMember && currentMember.phone) {
        momoIn.value = currentMember.phone;
      }
    }
    if (bankWrap) bankWrap.style.display = chan === 'BANK' ? 'grid' : 'none';
    if (bankIn) bankIn.required = chan === 'BANK';
    if (airtelCard) airtelCard.classList.toggle('is-highlighted', chan === 'MOMO');
    if (stanbicCard) stanbicCard.classList.toggle('is-highlighted', chan === 'BANK');
  }

  function ensureOfficialDepositDestinationsReadonly() {
    var airtelIn = document.getElementById('dpOfficialAirtelLine');
    var stanbicIn = document.getElementById('dpOfficialStanbicAcc');
    if (airtelIn) {
      airtelIn.readOnly = true;
      airtelIn.value = '0746788042';
    }
    if (stanbicIn) {
      stanbicIn.readOnly = true;
      stanbicIn.value = '9030029399920';
    }
  }

  document.querySelectorAll('.deposit-copy-btn').forEach(function (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var targetId = copyBtn.getAttribute('data-copy-target');
      var targetEl = targetId ? document.getElementById(targetId) : null;
      var val = targetEl ? String(targetEl.value || '').trim() : '';
      if (!val) return;
      var finishCopyFeedback = function () {
        var orig = copyBtn.textContent;
        copyBtn.textContent = 'Copied';
        setTimeout(function () { copyBtn.textContent = orig || 'Copy'; }, 1600);
      };
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(val).then(finishCopyFeedback).catch(function () {
          try { targetEl.select(); document.execCommand('copy'); } catch (_e) {}
          finishCopyFeedback();
        });
      } else {
        try { targetEl.select(); document.execCommand('copy'); } catch (_e) {}
        finishCopyFeedback();
      }
    });
  });

  function syncWithdrawChannelLabel() {
    var chanEl = document.getElementById('wdChannelSelect');
    var destIn = document.getElementById('wdDestinationInput');
    var lbl = document.querySelector('label[for="wdDestinationInput"]');
    var chan = String((chanEl && chanEl.value) || 'MOMO').toUpperCase();
    if (lbl) {
      if (chan === 'BANK') lbl.textContent = 'Destination Bank Account Number & Bank Name';
      else if (chan === 'CASH') lbl.textContent = 'Cash Desk Pickup Reference / Phone';
      else lbl.textContent = 'Mobile Money Phone Number (MTN / Airtel)';
    }
    if (destIn) {
      if (chan === 'BANK') destIn.placeholder = 'e.g., 9030012345678 (Stanbic Bank)';
      else if (chan === 'CASH') destIn.placeholder = 'e.g., Self collection at Kawempe Tula';
      else destIn.placeholder = 'e.g., 0772000000';
    }
  }

  function openDepositModal() {
    if (!depositModal) return;
    var fb = document.getElementById('depositFeedback');
    if (fb) fb.innerHTML = '';
    ensureOfficialDepositDestinationsReadonly();
    populateDepositAccountSelect();
    syncDepositChannelFields();
    site.openModal(depositModal);
  }

  function populateWithdrawSavingsSelect() {
    var sel = document.getElementById('wdSavingsSelect');
    if (!sel || !currentMember) return;
    var savList = currentMember.savings || [];
    if (!savList.length) {
      sel.innerHTML = '<option value="">General Available Balance (' + site.formatUGX(currentMember.balance || 0) + ')</option>';
      return;
    }
    sel.innerHTML = savList.map(function (s) {
      var st = site.normalizeSavingsStatus(s.account_type, s.status);
      return '<option value="' + site.escapeHtml(s.id) + '">' +
        site.escapeHtml((s.account_type || 'Current Account') + ' · ' + site.formatUGX(s.balance || 0) + ' [' + st + ']') +
      '</option>';
    }).join('');
  }

  function openWithdrawModal() {
    if (!withdrawModal) return;
    var fb = document.getElementById('withdrawFeedback');
    if (fb) fb.innerHTML = '';
    populateWithdrawSavingsSelect();
    var dest = document.getElementById('wdDestinationInput');
    if (dest && currentMember && !dest.value) dest.value = currentMember.phone || '';
    syncWithdrawChannelLabel();
    site.openModal(withdrawModal);
  }

  function openMemberServiceModal() {
    if (!memberServiceModal) return;
    var fb = document.getElementById('memberServiceFeedback');
    if (fb) fb.innerHTML = '';
    site.openModal(memberServiceModal);
  }

  function openNewAccountModal() {
    if (!openAccountModal) return;
    var fb = document.getElementById('memberOpenAccountFeedback');
    if (fb) fb.innerHTML = '';
    site.openModal(openAccountModal);
  }

  var dpChanEl = document.getElementById('dpChannelSelect');
  if (dpChanEl) dpChanEl.addEventListener('change', syncDepositChannelFields);
  var wdChanEl = document.getElementById('wdChannelSelect');
  if (wdChanEl) wdChanEl.addEventListener('change', syncWithdrawChannelLabel);

  ['openDepositModalBtn', 'openDepositModalBtn2'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', openDepositModal);
  });
  var closeDpBtn = document.getElementById('closeDepositModalBtn');
  if (closeDpBtn && depositModal) closeDpBtn.addEventListener('click', function () { site.closeModal(depositModal); });

  ['openWithdrawModalBtn', 'openWithdrawModalBtn2'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', openWithdrawModal);
  });
  var closeWdBtn = document.getElementById('closeWithdrawModalBtn');
  if (closeWdBtn && withdrawModal) closeWdBtn.addEventListener('click', function () { site.closeModal(withdrawModal); });

  ['openMemberServiceBtn', 'openMemberServiceBtn2'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', openMemberServiceModal);
  });
  var closeMsBtn = document.getElementById('closeMemberServiceModalBtn');
  if (closeMsBtn && memberServiceModal) closeMsBtn.addEventListener('click', function () { site.closeModal(memberServiceModal); });

  ['openNewAccountModalBtn', 'openNewAccountModalBtn2'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', openNewAccountModal);
  });
  var closeOaModalBtn = document.getElementById('closeOpenAccountModalBtn');
  if (closeOaModalBtn && openAccountModal) closeOaModalBtn.addEventListener('click', function () { site.closeModal(openAccountModal); });

  var memberOpenAccountForm = document.getElementById('memberOpenAccountForm');
  if (memberOpenAccountForm) {
    memberOpenAccountForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fb = document.getElementById('memberOpenAccountFeedback');
      if (fb) fb.innerHTML = '';
      var token = getToken();
      if (!token) return;
      var productType = (document.getElementById('moaProductSelect') && document.getElementById('moaProductSelect').value) || 'Secure Savings';
      var notes = (document.getElementById('moaNotesInput') && document.getElementById('moaNotesInput').value.trim()) || '';
      var btn = document.getElementById('moaSubmitBtn');
      if (btn) btn.disabled = true;

      site.apiFetch('/api/member/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ product_type: productType, notes: notes })
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Could not submit new account request.') + '</div>';
            return;
          }
          memberOpenAccountForm.reset();
          if (fb) fb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Account request submitted! Your SIG account number will appear once approved.') + '</div>';
          loadMemberProfile();
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error submitting account request.</div>';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
        });
    });
  }

  var depositForm = document.getElementById('depositForm');
  if (depositForm) {
    depositForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fb = document.getElementById('depositFeedback');
      if (fb) fb.innerHTML = '';
      var token = getToken();
      if (!token) return;
      var accId = document.getElementById('dpAccountSelect').value;
      var amt = Math.round(Number(document.getElementById('dpAmountInput').value || 0));
      var chan = String((document.getElementById('dpChannelSelect') || {}).value || 'MOMO').toUpperCase();
      var momoPhone = ((document.getElementById('dpMomoPhoneInput') || {}).value || '').trim();
      var bankAccNo = ((document.getElementById('dpBankAccInput') || {}).value || '').trim();
      var bankName = ((document.getElementById('dpBankNameInput') || {}).value || '').trim();
      var ref = (document.getElementById('dpRefInput').value || '').trim();
      var notes = (document.getElementById('dpNotesInput').value || '').trim();
      var btn = document.getElementById('dpSubmitBtn');
      if (amt < 1000) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Deposit amount must be at least UGX 1,000.</div>';
        return;
      }
      if (chan === 'MOMO' && momoPhone.replace(/\D/g, '').length < 9) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Enter a valid Mobile Money phone number for Mobile Money deposits.</div>';
        return;
      }
      if (chan === 'BANK' && bankAccNo.length < 4) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Enter the Bank Account Number for Bank Transfer deposits.</div>';
        return;
      }
      if (btn) btn.disabled = true;

      site.apiFetch('/api/member/deposit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          account_id: accId ? Number(accId) : null,
          amount: amt,
          channel: chan,
          payment_phone: chan === 'MOMO' ? momoPhone : '',
          bank_account_no: chan === 'BANK' ? bankAccNo : '',
          bank_name: chan === 'BANK' ? bankName : '',
          reference: ref,
          notes: notes
        })
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Unable to submit deposit request.') + '</div>';
            return;
          }
          depositForm.reset();
          syncDepositChannelFields();
          if (fb) fb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Deposit request submitted to Admin & Finance.') + '</div>';
          loadMemberProfile();
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error submitting deposit request.</div>';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
        });
    });
  }

  var withdrawForm = document.getElementById('withdrawForm');
  if (withdrawForm) {
    withdrawForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fb = document.getElementById('withdrawFeedback');
      if (fb) fb.innerHTML = '';
      var token = getToken();
      if (!token) return;
      var savId = document.getElementById('wdSavingsSelect').value;
      var amt = Math.round(Number(document.getElementById('wdAmountInput').value || 0));
      var chan = document.getElementById('wdChannelSelect').value;
      var dest = document.getElementById('wdDestinationInput').value.trim();
      var purpose = document.getElementById('wdPurposeInput').value.trim();
      var btn = document.getElementById('wdSubmitBtn');
      if (btn) btn.disabled = true;

      site.apiFetch('/api/member/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          savings_id: savId ? Number(savId) : null,
          amount: amt,
          channel: chan,
          destination: dest,
          purpose: purpose
        })
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Unable to submit withdrawal request.') + '</div>';
            return;
          }
          withdrawForm.reset();
          if (fb) fb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Withdrawal request submitted for Manager approval (Ledger impact: NONE).') + '</div>';
          loadMemberProfile();
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error submitting withdrawal request.</div>';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
        });
    });
  }

  var memberServiceForm = document.getElementById('memberServiceForm');
  if (memberServiceForm) {
    memberServiceForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fb = document.getElementById('memberServiceFeedback');
      if (fb) fb.innerHTML = '';
      var token = getToken();
      if (!token) return;
      var btn = document.getElementById('msSubmitBtn');
      if (btn) btn.disabled = true;

      site.apiFetch('/api/member/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          request_type: document.getElementById('msTypeSelect').value,
          title: document.getElementById('msTitleInput').value.trim(),
          amount: Number(document.getElementById('msAmountInput').value || 0),
          notes: document.getElementById('msNotesInput').value.trim()
        })
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Could not submit service request.') + '</div>';
            return;
          }
          memberServiceForm.reset();
          if (fb) fb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Service request submitted to Operations.') + '</div>';
          loadMemberProfile();
        })
        .catch(function () {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Network error submitting service request.</div>';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
        });
    });
  }

  // Table search & filter listeners
  var invSearchEl = document.getElementById('memInvSearch');
  if (invSearchEl) invSearchEl.addEventListener('input', function () {
    if (currentMember) renderMemberInvestmentsTable(currentMember.investments || []);
  });
  var reqSearchEl = document.getElementById('memReqSearch');
  var reqFilterEl = document.getElementById('memReqFilter');
  if (reqSearchEl) reqSearchEl.addEventListener('input', function () {
    if (currentMember) renderMemberRequestsTable(currentMember);
  });
  if (reqFilterEl) reqFilterEl.addEventListener('change', function () {
    if (currentMember) renderMemberRequestsTable(currentMember);
  });
  var recSearchEl = document.getElementById('memRecSearch');
  if (recSearchEl) recSearchEl.addEventListener('input', function () {
    if (currentMember) renderMemberReceiptsTable(currentMember.receipts || []);
  });

  // Slide-out 3-bars quick access drawer bindings
  var drawerToggleBtn = document.getElementById('clientDrawerToggleBtn');
  var drawerCloseBtn = document.getElementById('closeClientDrawerBtn');
  var drawerBackdropEl = document.getElementById('clientDrawerBackdrop');
  if (drawerToggleBtn) drawerToggleBtn.addEventListener('click', openClientDrawer);
  if (drawerCloseBtn) drawerCloseBtn.addEventListener('click', closeClientDrawer);
  if (drawerBackdropEl) drawerBackdropEl.addEventListener('click', closeClientDrawer);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var drawer = document.getElementById('clientQuickDrawer');
      if (drawer && drawer.classList.contains('open')) closeClientDrawer();
    }
  });

  document.querySelectorAll('#clientQuickDrawer [data-drawer-subtab]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = btn.getAttribute('data-drawer-subtab');
      closeClientDrawer();
      switchPortalSubtab(target);
    });
  });

  document.querySelectorAll('#clientQuickDrawer [data-drawer-action]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.getAttribute('data-drawer-action');
      closeClientDrawer();
      if (action === 'deposit') openDepositModal();
      else if (action === 'withdraw') openWithdrawModal();
      else if (action === 'open-account') openNewAccountModal();
      else if (action === 'service') openMemberServiceModal();
      else if (action === 'alerts') {
        var tBtn = document.getElementById('testClientPushBtn');
        if (tBtn) tBtn.click();
      } else if (action === 'password') {
        var pBtn = document.getElementById('openChangePassBtn');
        if (pBtn) pBtn.click();
      } else if (action === 'logout') {
        handleSignOutToMainSite();
      }
    });
  });

  var openQuickChatBtn = document.getElementById('openQuickChatBtn');
  if (openQuickChatBtn) {
    openQuickChatBtn.addEventListener('click', function () {
      switchPortalSubtab('mem-tab-admin-chat');
    });
  }

  var refreshChatBtn = document.getElementById('refreshClientChatBtn');
  if (refreshChatBtn) {
    refreshChatBtn.addEventListener('click', function () {
      loadClientSupportChat().then(function () { markClientChatRead(); });
    });
  }

  var clientChatInput = document.getElementById('clientAdminChatInput');
  if (clientChatInput) {
    clientChatInput.addEventListener('input', function () {
      if (!clientTypingSent) {
        clientTypingSent = true;
        sendClientTypingFrame(true);
      }
      if (clientTypingIdleTimer) clearTimeout(clientTypingIdleTimer);
      clientTypingIdleTimer = setTimeout(function () {
        clientTypingSent = false;
        sendClientTypingFrame(false);
      }, 2200);
    });
  }

  var clientChatForm = document.getElementById('clientAdminChatForm');
  if (clientChatForm) {
    clientChatForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var token = getToken();
      if (!token || !currentMember) return;
      var inp = document.getElementById('clientAdminChatInput');
      var text = inp ? inp.value.trim() : '';
      if (!text) return;
      var sendBtn = document.getElementById('clientAdminChatSendBtn');
      var clientMsgId = 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      if (inp) inp.value = '';
      if (clientTypingIdleTimer) clearTimeout(clientTypingIdleTimer);
      clientTypingSent = false;
      sendClientTypingFrame(false);

      upsertClientChatMessage({
        client_msg_id: clientMsgId,
        sender_type: 'member',
        sender_name: currentMember.name || 'You',
        message: text,
        is_read_by_admin: 0,
        _pending: true,
        created_at: new Date().toISOString()
      });
      renderClientChatMessages();

      if (sendBtn) sendBtn.disabled = true;
      site.apiFetch('/api/member/support-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ message: text, client_msg_id: clientMsgId })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error((res.data && res.data.error) || 'Message failed');
          if (res.data && res.data.message) {
            upsertClientChatMessage(res.data.message);
            renderClientChatMessages();
          }
        })
        .catch(function (err) {
          clientChatMessages = clientChatMessages.filter(function (m) { return m.client_msg_id !== clientMsgId; });
          renderClientChatMessages();
          if (inp && !inp.value) inp.value = text;
          var tel = document.getElementById('clientChatTypingIndicator');
          if (tel) tel.textContent = (err && err.message) || 'Could not send message. Try again.';
        })
        .finally(function () {
          if (sendBtn) sendBtn.disabled = false;
        });
    });
  }

  loadMemberProfile();
})();
