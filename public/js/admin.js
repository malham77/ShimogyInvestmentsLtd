/* Admin Operations Console Controller */
(function () {
  'use strict';

  var site = window.ShimogySite;
  var TOKEN_KEY = 'shimogy_admin_token';
  var REFRESH_TOKEN_KEY = 'shimogy_admin_refresh_token';
  var memoryToken = '';
  var memoryRefreshToken = '';
  var refreshInFlightPromise = null;
  var adminPieChart = null;
  var adminBarChart = null;
  var adminTxPipelineChart = null;
  var adminChannelReconChart = null;
  var techMarketBarChart = null;
  var DEFAULT_LOGO_URL = 'assets/shimogy/shimogy_app_logo.jpg';
  var state = {
    databaseMode: 'sqlite',
    currentAdminEmail: '',
    staffUser: null,
    kpis: {},
    channelReconciliation: {},
    onlineStaffUsers: [],
    clientChatUnreadCount: 0,
    servicesCatalogue: [],
    routingRules: [],
    accounts: [],
    accountApplications: [],
    transactionRequests: [],
    financeExecutions: [],
    ledgerEntries: [],
    receipts: [],
    reversals: [],
    advisoryEnquiries: [],
    commConsent: [],
    templates: [],
    campaigns: [],
    deliveries: [],
    auditEvents: [],
    boardRoomMessages: [],
    staffUsers: [],
    backupStatus: null,
    settings: {},
    members: [],
    investments: [],
    savings: [],
    loans: [],
    memberCycles: [],
    plans: [],
    publicCycles: [],
    updates: [],
    heroSlides: [],
    testimonials: [],
    requests: [],
    deletionRequests: [],
    cycleExitRequests: [],
    passwordChanges: [],
    scheduledAppointments: [],
    internalExpenses: [],
    staffTasks: [],
    opsLimits: { finance_simple_tx_limit: 1000000, manager_expense_limit: 1000000 }
  };

  var activeOpsTeam = 'all';
  var aptCountdownTimer = null;
  var activeEnquiryPhone = '';

  var staffWs = null;
  var staffWsToken = '';
  var staffWsReconnectTimer = null;
  var staffWsAttempts = 0;
  var staffWsEverOpened = false;
  var staffChatFallbackPoll = null;
  var activeStaffChannel = 'general';
  var staffChatMessagesByChannel = {};
  var staffChatUnreadByChannel = {};
  var staffChatReplyTarget = null;
  var staffChatPendingAttachUrl = '';
  var staffTypingSent = false;
  var staffTypingIdleTimer = null;
  var staffRemoteTypingTimer = null;

  var adminClientThreads = [];
  var activeClientChatMemberId = null;
  var activeClientChatMessages = [];
  var adminClientTypingSent = false;
  var adminClientTypingIdleTimer = null;
  var adminClientRemoteTypingTimer = null;
  var staffEditingMsgId = null;
  var adminClientEditingMsgId = null;
  var staffRealtimeUnsub = null;
  var staffPollInFlight = false;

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

  function tryRefreshAdminSession() {
    if (refreshInFlightPromise) return refreshInFlightPromise;
    var rt = getRefreshToken();
    if (!rt) return Promise.resolve('');
    refreshInFlightPromise = site.apiFetch('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: getToken() ? ('Bearer ' + getToken()) : ''
      },
      body: JSON.stringify({ refresh_token: rt, accountType: 'admin' })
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

  function apiFetch(url, options) {
    var opts = Object.assign({}, options || {});
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    var token = getToken();
    if (token) opts.headers.Authorization = 'Bearer ' + token;
    return site.apiFetch(url, opts).then(function (r) {
      if (r.status === 401 && !opts._retriedRefresh && String(url || '').indexOf('/api/auth/refresh') === -1 && getRefreshToken()) {
        return tryRefreshAdminSession().then(function (newTok) {
          if (newTok) {
            var retryOpts = Object.assign({}, opts, {
              _retriedRefresh: true,
              headers: Object.assign({}, opts.headers, { Authorization: 'Bearer ' + newTok })
            });
            return apiFetch(url, retryOpts);
          }
          return r.text().then(function (txt) {
            var data = {};
            try { data = txt ? JSON.parse(txt) : {}; } catch (_e) { data = { error: 'Server returned an unexpected response (' + r.status + ').' }; }
            var err = new Error(data.error || 'Request failed (' + r.status + ')');
            err.status = r.status;
            throw err;
          });
        });
      }
      return r.text().then(function (txt) {
        var data = {};
        try { data = txt ? JSON.parse(txt) : {}; } catch (_e) { data = { error: 'Server returned an unexpected response (' + r.status + ').' }; }
        if (!r.ok) {
          var err = new Error(data.error || 'Request failed (' + r.status + ')');
          err.status = r.status;
          throw err;
        }
        if (opts.method && String(opts.method).toUpperCase() !== 'GET') {
          try { sessionStorage.removeItem('shimogy_site_data_v1'); } catch (_e) {}
        }
        return data;
      });
    });
  }

  function showToast(msg, isError) {
    var el = document.getElementById('globalAdminToast');
    if (!el) return;
    el.innerHTML = '<div class="alert-box ' + (isError ? 'alert-error' : 'alert-success') + '">' + site.escapeHtml(msg) + '</div>';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function getPreviewCaption(imgEl) {
    var box = imgEl ? imgEl.closest('.img-preview-box') : null;
    return box ? box.querySelector('.img-preview-caption') : null;
  }

  function setPreviewCaption(imgEl, msg, tone) {
    var cap = getPreviewCaption(imgEl);
    if (!cap) return;
    if (!cap.dataset.defaultCaption) {
      cap.dataset.defaultCaption = cap.textContent;
    }
    cap.textContent = msg || cap.dataset.defaultCaption;
    cap.style.color = tone === 'error' ? 'var(--danger-text)' : (tone === 'ok' ? 'var(--success-text)' : '');
  }

  function setPreviewImg(previewImgId, url, fallbackUrl) {
    var imgEl = document.getElementById(previewImgId);
    if (!imgEl) return;
    imgEl.setAttribute('referrerpolicy', 'no-referrer');
    var rawUrl = String(url || '').trim();
    var sanitized = rawUrl ? site.sanitizeUrl(rawUrl, '', true) : '';
    if (rawUrl && !sanitized) {
      imgEl.dataset.fallbackMode = 'invalid';
      imgEl.src = site.assetUrl(fallbackUrl || DEFAULT_LOGO_URL);
      setPreviewCaption(imgEl, 'Enter a valid image link (https://...) or upload a file from your device.', 'error');
      return;
    }
    imgEl.dataset.fallbackMode = sanitized ? 'custom' : 'default';
    imgEl.src = site.assetUrl(sanitized || fallbackUrl || DEFAULT_LOGO_URL);
    if (!sanitized) {
      setPreviewCaption(imgEl, '', '');
    }
  }

  function bindImagePreview(urlInputId, previewImgId, fallbackUrl) {
    var urlEl = document.getElementById(urlInputId);
    var imgEl = document.getElementById(previewImgId);
    if (!urlEl || !imgEl) return;
    imgEl.setAttribute('referrerpolicy', 'no-referrer');
    imgEl.addEventListener('load', function () {
      if (imgEl.dataset.fallbackMode === 'custom') {
        setPreviewCaption(imgEl, 'Image preview loaded and ready to save across all devices.', 'ok');
      }
    });
    imgEl.addEventListener('error', function () {
      var safeFallback = site.assetUrl(fallbackUrl);
      if (imgEl.dataset.fallbackMode === 'custom') {
        setPreviewCaption(imgEl, 'Unable to load that image URL — check that it is a direct public image link or upload a file.', 'error');
      }
      if (fallbackUrl && imgEl.getAttribute('src') !== safeFallback) {
        imgEl.dataset.fallbackMode = 'default';
        imgEl.src = safeFallback;
      }
    });
    var sync = function () { setPreviewImg(previewImgId, urlEl.value, fallbackUrl); };
    urlEl.addEventListener('input', sync);
    urlEl.addEventListener('change', sync);
  }

  function compressImageDataUrl(dataUrl, maxDim, quality, cb) {
    var str = String(dataUrl || '');
    if (!str.startsWith('data:image/') || str.length <= 95000) {
      cb(str);
      return;
    }
    var img = new Image();
    img.onload = function () {
      try {
        var w = img.width || maxDim;
        var h = img.height || maxDim;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        var out = canvas.toDataURL('image/jpeg', quality);
        if (out.length > 112000) {
          out = canvas.toDataURL('image/jpeg', 0.52);
        }
        cb(out);
      } catch (_e) {
        cb(str);
      }
    };
    img.onerror = function () { cb(str); };
    img.src = str;
  }

  // Image upload helper (File -> compressed base64 -> /api/admin/upload -> sets target input URL + preview)
  function bindImageUpload(fileInputId, targetUrlInputId, previewImgId, fallbackUrl) {
    var fileEl = document.getElementById(fileInputId);
    var urlEl = document.getElementById(targetUrlInputId);
    if (!fileEl || !urlEl) return;
    fileEl.addEventListener('change', function () {
      var file = fileEl.files && fileEl.files[0];
      if (!file) return;
      if (file.size > 3 * 1024 * 1024) {
        var previewErrEl = previewImgId ? document.getElementById(previewImgId) : null;
        if (previewErrEl) setPreviewCaption(previewErrEl, 'File too large: Maximum upload size is 3 MB per image.', 'error');
        showToast('File rejected: Maximum upload size is 3 MB per image.', true);
        fileEl.value = '';
        return;
      }
      var previewEl = previewImgId ? document.getElementById(previewImgId) : null;
      if (previewEl) setPreviewCaption(previewEl, 'Uploading image to database...', '');
      var reader = new FileReader();
      reader.onload = function () {
        compressImageDataUrl(reader.result, 900, 0.74, function (finalDataUrl) {
          apiFetch('/api/admin/upload', {
            method: 'POST',
            body: JSON.stringify({ filename: file.name, dataUrl: finalDataUrl })
          })
            .then(function (res) {
              urlEl.value = res.url;
              urlEl.dispatchEvent(new Event('change'));
              if (previewImgId) setPreviewImg(previewImgId, res.url, fallbackUrl);
              showToast('Image uploaded to database and ready for all online visitors.', false);
            })
            .catch(function (err) {
              if (previewEl) setPreviewCaption(previewEl, 'Upload failed: ' + err.message, 'error');
              showToast('Upload failed: ' + err.message, true);
            })
            .finally(function () {
              fileEl.value = '';
            });
        });
      };
      reader.readAsDataURL(file);
    });
  }

  function closeMobileSidebar() {
    var sidebar = document.getElementById('adminSidebar');
    var backdrop = document.getElementById('adminSidebarBackdrop');
    if (sidebar) sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
  }

  function normalizeRole(role) {
    var r = String(role || '').trim().toLowerCase();
    if (r === 'admin' || r === 'md' || r === 'board') return 'md_board';
    if (r === 'tech' || r === 'marketing' || r === 'tech_marketing') return 'tech_market';
    return r || 'operations';
  }

  function isMdAdmin(role) {
    var r = String(role || '').trim().toLowerCase();
    return r === 'admin' || r === 'md_board' || r === 'md' || r === 'board';
  }

  function canAccessClientChat(role) {
    return isMdAdmin(role) || normalizeRole(role) === 'operations';
  }

  function normalizeWaDigits(phone) {
    var d = String(phone || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.charAt(0) === '0' && d.length >= 9) return '256' + d.slice(1);
    return d;
  }

  function openExternalLinkSafe(url) {
    var safe = site.sanitizeUrl(String(url || ''), '', false);
    if (!safe || safe.indexOf('http') !== 0) return false;
    var a = document.createElement('a');
    a.href = safe;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  }

  function formatTeamLabel(team) {
    var t = String(team || '').trim().toLowerCase();
    if (t === 'smart_loans') return 'Smart Loan Team';
    if (t === 'savings') return 'Savings Team';
    if (t === 'investments') return 'Investments Team';
    if (t === 'advisory') return 'Advisory Team';
    if (t === 'smart_cycles') return 'Smart Cycles Team';
    return t ? t.replace(/_/g, ' ') : '--';
  }

  function formatDeptLabel(role) {
    var r = normalizeRole(role);
    if (r === 'md_board') return 'MD / Board';
    if (r === 'tech_market') return 'Tech & Marketing';
    if (r === 'operations') return 'Operations';
    if (r === 'manager') return 'Manager';
    if (r === 'finance') return 'Finance';
    return r.toUpperCase();
  }

  function isRolePermitted(rolesAttr, role) {
    if (!rolesAttr) return true;
    var list = String(rolesAttr).split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
    var r = String(role || '').trim().toLowerCase();
    var nr = normalizeRole(r);
    if (list.indexOf(r) !== -1 || list.indexOf(nr) !== -1) return true;
    if (isMdAdmin(r) && (list.indexOf('admin') !== -1 || list.indexOf('md_board') !== -1)) return true;
    return false;
  }

  function isStaffChannelAllowed(role, channel) {
    var ch = String(channel || 'general').trim().toLowerCase();
    if (ch === 'general') return true;
    if (isMdAdmin(role)) {
      return ch === 'operations' || ch === 'manager' || ch === 'finance' || ch === 'tech_market' || ch === 'leadership';
    }
    return ch === normalizeRole(role);
  }

  function activateSubtabInContainer(container, subtabId) {
    if (!container || !subtabId) return;
    var buttons = container.querySelectorAll('.subtab-btn[data-subtab]');
    var panels = container.querySelectorAll('.subtab-panel');
    buttons.forEach(function (btn) {
      var active = btn.getAttribute('data-subtab') === subtabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    panels.forEach(function (p) {
      p.classList.toggle('active', p.id === subtabId);
    });
    if (subtabId === 'ov-sub-graphs') {
      requestAnimationFrame(function () {
        if (adminPieChart && typeof adminPieChart.resize === 'function') adminPieChart.resize();
        if (adminBarChart && typeof adminBarChart.resize === 'function') adminBarChart.resize();
        if (adminTxPipelineChart && typeof adminTxPipelineChart.resize === 'function') adminTxPipelineChart.resize();
        if (adminChannelReconChart && typeof adminChannelReconChart.resize === 'function') adminChannelReconChart.resize();
      });
    }
  }

  function initAdminSubtabs() {
    document.querySelectorAll('.workspace-subtabs').forEach(function (tablist) {
      tablist.querySelectorAll('.subtab-btn[data-subtab]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var parentPanel = tablist.closest('.tab-panel');
          activateSubtabInContainer(parentPanel, btn.getAttribute('data-subtab'));
        });
      });
    });
  }

  function applyRoleAccess() {
    var user = state.staffUser || { role: 'operations', name: 'Staff', staff_code: 'STF', approval_limit: 0 };
    var role = normalizeRole(user.role || 'operations');
    var idBar = document.getElementById('staffIdentityBar');
    if (idBar) {
      idBar.innerHTML =
        '<span class="role-tag role-' + site.escapeHtml(role) + '">' + site.escapeHtml(formatDeptLabel(role)) + '</span>' +
        '<span>' + site.escapeHtml(user.name || user.email || '') + ' (' + site.escapeHtml(user.staff_code || 'STAFF') + ')</span>';
    }

    document.querySelectorAll('[data-roles]').forEach(function (el) {
      var allowed = isRolePermitted(el.getAttribute('data-roles'), role);
      if (el.tagName === 'OPTION') {
        el.disabled = !allowed;
        el.hidden = !allowed;
      } else {
        el.style.display = allowed ? '' : 'none';
        var formCtrls = [];
        if (el.matches && el.matches('input, select, textarea')) formCtrls.push(el);
        if (el.querySelectorAll) {
          Array.prototype.forEach.call(el.querySelectorAll('input, select, textarea'), function (c) {
            formCtrls.push(c);
          });
        }
        formCtrls.forEach(function (ctrl) {
          if (!allowed) {
            if (ctrl.required) ctrl.dataset.origRequired = '1';
            ctrl.required = false;
            ctrl.disabled = true;
          } else {
            if (ctrl.hasAttribute('data-roles') && !isRolePermitted(ctrl.getAttribute('data-roles'), role)) return;
            var closestRoleEl = ctrl.closest ? ctrl.closest('[data-roles]') : null;
            if (closestRoleEl && closestRoleEl !== el && !isRolePermitted(closestRoleEl.getAttribute('data-roles'), role)) return;
            ctrl.disabled = false;
            if (ctrl.dataset.origRequired === '1') ctrl.required = true;
          }
        });
      }
    });

    document.querySelectorAll('.workspace-subtabs').forEach(function (tablist) {
      var activeBtn = tablist.querySelector('.subtab-btn.active');
      if (activeBtn && activeBtn.style.display === 'none') {
        var firstVisible = Array.prototype.find.call(tablist.querySelectorAll('.subtab-btn[data-subtab]'), function (b) {
          return b.style.display !== 'none';
        });
        if (firstVisible) {
          activateSubtabInContainer(tablist.closest('.tab-panel'), firstVisible.getAttribute('data-subtab'));
        }
      }
    });

    var expSelect = document.getElementById('expTypeSelect');
    if (expSelect && expSelect.selectedOptions && expSelect.selectedOptions[0] && expSelect.selectedOptions[0].disabled) {
      var firstValidOpt = Array.prototype.find.call(expSelect.options || [], function (opt) { return !opt.disabled; });
      if (firstValidOpt) expSelect.value = firstValidOpt.value;
    }

    var setCompanyEl = document.getElementById('setCompanyName');
    if (setCompanyEl) {
      setCompanyEl.required = isMdAdmin(user.role || 'operations');
    }

    if (!isStaffChannelAllowed(role, activeStaffChannel)) {
      activeStaffChannel = 'general';
      document.querySelectorAll('#staffChatChannelsList .wa-channel-btn').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-channel') === 'general');
      });
    }

    var activePanel = document.querySelector('.tab-panel.active');
    if (activePanel && activePanel.hasAttribute('data-roles') && !isRolePermitted(activePanel.getAttribute('data-roles'), role)) {
      switchTab('tab-overview', 'Dashboard Overview');
    }
  }

  // Sidebar & Tabs Navigation
  function switchTab(tabId, labelText) {
    var role = state.staffUser ? normalizeRole(state.staffUser.role) : 'operations';
    var target = document.getElementById(tabId);
    if (target && target.hasAttribute('data-roles') && !isRolePermitted(target.getAttribute('data-roles'), role)) {
      tabId = 'tab-overview';
      target = document.getElementById('tab-overview');
      labelText = 'Dashboard Overview';
    }
    document.querySelectorAll('.tab-panel').forEach(function (p) { p.classList.remove('active'); });
    document.querySelectorAll('.sidebar-link').forEach(function (l) { l.classList.remove('active'); });
    if (target) {
      target.classList.add('active');
      if (site && typeof site.observeReveals === 'function') {
        site.observeReveals(target);
      }
    }
    var activeBtn = document.querySelector('.sidebar-link[data-tab="' + tabId + '"]');
    if (activeBtn) {
      activeBtn.classList.add('active');
      document.getElementById('activeTabTitle').textContent = labelText || activeBtn.textContent.trim();
    }
    if (tabId === 'tab-overview') {
      requestAnimationFrame(function () {
        if (adminTxPipelineChart && typeof adminTxPipelineChart.resize === 'function') adminTxPipelineChart.resize();
        if (adminChannelReconChart && typeof adminChannelReconChart.resize === 'function') adminChannelReconChart.resize();
        if (techMarketBarChart && typeof techMarketBarChart.resize === 'function') techMarketBarChart.resize();
        if (adminPieChart && typeof adminPieChart.resize === 'function') adminPieChart.resize();
        if (adminBarChart && typeof adminBarChart.resize === 'function') adminBarChart.resize();
      });
    } else if (tabId === 'tab-staff-chat') {
      staffChatUnreadByChannel[activeStaffChannel] = 0;
      updateStaffChatBadges();
      loadStaffGroupChat(activeStaffChannel);
      var scInp = document.getElementById('staffChatInput');
      if (scInp) setTimeout(function () { scInp.focus(); }, 60);
    } else if (tabId === 'tab-client-chat') {
      loadClientChatThreads().then(function () {
        if (activeClientChatMemberId) {
          openClientChatThread(activeClientChatMemberId);
        }
      });
    } else if (tabId === 'tab-account' && state.currentAdminEmail) {
      var secEmailEl = document.getElementById('secAdminEmail');
      if (secEmailEl && !secEmailEl.dataset.userEdited) {
        secEmailEl.value = state.currentAdminEmail;
      }
      loadAuthorizedAdmins();
    } else if (tabId === 'tab-alerts') {
      loadSecurityAlerts();
    } else if (tabId === 'tab-md-finance') {
      loadMdFinancialStatus();
    }
    closeMobileSidebar();
  }

  document.querySelectorAll('.sidebar-link').forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchTab(btn.getAttribute('data-tab'), btn.textContent.trim());
    });
  });

  var toggleBtn = document.getElementById('sidebarToggleBtn');
  var sidebarBackdrop = document.getElementById('adminSidebarBackdrop');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', function () {
      var sidebar = document.getElementById('adminSidebar');
      var willOpen = sidebar ? !sidebar.classList.contains('open') : false;
      if (sidebar) sidebar.classList.toggle('open', willOpen);
      if (sidebarBackdrop) sidebarBackdrop.classList.toggle('open', willOpen);
    });
  }
  if (sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  }

  function renderStaffOverviewCharts() {
    if (typeof window.Chart !== 'function') return;

    var pipeCanvas = document.getElementById('adminTxPipelineBar');
    var reconCanvas = document.getElementById('adminChannelReconBar');
    var tmCanvas = document.getElementById('techMarketContentBar');
    if (!pipeCanvas && !reconCanvas && !tmCanvas) return;

    if (adminTxPipelineChart) {
      adminTxPipelineChart.destroy();
      adminTxPipelineChart = null;
    }
    if (adminChannelReconChart) {
      adminChannelReconChart.destroy();
      adminChannelReconChart = null;
    }
    if (techMarketBarChart) {
      techMarketBarChart.destroy();
      techMarketBarChart = null;
    }

    var isDark = document.documentElement.classList.contains('dark');
    var legendColor = isDark ? '#F1F5F9' : '#0A192F';
    var tickMuted = isDark ? '#CBD5E1' : '#475569';
    var gridColor = isDark ? 'rgba(148, 163, 184, 0.2)' : '#E2E8F0';
    var k = state.kpis || {};

    var staffRole = state.staffUser ? normalizeRole(state.staffUser.role) : 'operations';
    var isAdmin = isMdAdmin(state.staffUser && state.staffUser.role);

    if (pipeCanvas && (isAdmin || staffRole === 'operations' || staffRole === 'manager' || staffRole === 'finance')) {
      var pipeLabels = [];
      var pipeData = [];
      var pipeColors = [];
      if (isAdmin) {
        pipeLabels = ['Mgr Pending', 'Finance Queue', 'Posted', 'Account Apps', 'Advisory'];
        pipeData = [Number(k.tx_submitted || 0), Number(k.tx_approved_pending || 0), Number(k.tx_posted || 0), Number(k.accounts_pending || 0), Number(k.enquiries_new || 0)];
        pipeColors = ['#F59E0B', '#0EA5E9', '#10B981', '#2563EB', '#8B5CF6'];
      } else if (staffRole === 'operations') {
        pipeLabels = ['My/Pending Tx', 'Account Apps', 'Advisory'];
        pipeData = [Number(k.tx_submitted || 0), Number(k.accounts_pending || 0), Number(k.enquiries_new || 0)];
        pipeColors = ['#F59E0B', '#2563EB', '#8B5CF6'];
      } else if (staffRole === 'manager') {
        pipeLabels = ['Mgr Pending', 'Account Apps', 'Advisory'];
        pipeData = [Number(k.tx_submitted || 0), Number(k.accounts_pending || 0), Number(k.enquiries_new || 0)];
        pipeColors = ['#F59E0B', '#2563EB', '#8B5CF6'];
      } else if (staffRole === 'finance') {
        pipeLabels = ['Finance Queue', 'Executed & Receipted'];
        pipeData = [Number(k.tx_approved_pending || 0), Number(k.tx_posted || 0)];
        pipeColors = ['#0EA5E9', '#10B981'];
      }

      adminTxPipelineChart = new window.Chart(pipeCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: pipeLabels,
          datasets: [{
            label: 'Operational Queue Count',
            data: pipeData,
            backgroundColor: pipeColors,
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false }
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: { stepSize: 1, precision: 0, color: tickMuted, font: { size: 11 } },
              grid: { color: gridColor }
            },
            x: {
              ticks: { color: legendColor, font: { size: 11, weight: '600' } },
              grid: { display: false }
            }
          }
        }
      });
    }

    if (reconCanvas && (isAdmin || staffRole === 'finance')) {
      var cr = state.channelReconciliation || {};
      var cashRec = cr.CASH || {};
      var momoRec = cr.MOMO || {};
      var bankRec = cr.BANK || {};
      adminChannelReconChart = new window.Chart(reconCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: ['Cash Desk', 'Mobile Money', 'Bank Transfer'],
          datasets: [
            {
              label: 'Pending Execution (UGX)',
              data: [
                Number(cashRec.pending_amount || 0),
                Number(momoRec.pending_amount || 0),
                Number(bankRec.pending_amount || 0)
              ],
              backgroundColor: '#F59E0B',
              borderRadius: 6
            },
            {
              label: 'Executed & Posted (UGX)',
              data: [
                Number(cashRec.posted_amount || 0),
                Number(momoRec.posted_amount || 0),
                Number(bankRec.posted_amount || 0)
              ],
              backgroundColor: '#10B981',
              borderRadius: 6
            }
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
    }

    if (tmCanvas && state.staffUser && normalizeRole(state.staffUser.role) === 'tech_market') {
      techMarketBarChart = new window.Chart(tmCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: ['Plans', 'Cycles', 'Updates', 'Hero Slides', 'Stories'],
          datasets: [{
            label: 'Published Items',
            data: [
              Number(k.plansCount !== undefined ? k.plansCount : (state.plans || []).length),
              Number(k.cyclesCount !== undefined ? k.cyclesCount : (state.publicCycles || []).length),
              Number(k.updatesCount !== undefined ? k.updatesCount : (state.updates || []).length),
              Number(k.slidesCount !== undefined ? k.slidesCount : (state.heroSlides || []).length),
              Number(k.testimonialsCount !== undefined ? k.testimonialsCount : (state.testimonials || []).length)
            ],
            backgroundColor: ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#6366F1'],
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: {
              beginAtZero: true,
              ticks: { stepSize: 1, precision: 0, color: tickMuted, font: { size: 11 } },
              grid: { color: gridColor }
            },
            x: {
              ticks: { color: legendColor, font: { size: 11, weight: '600' } },
              grid: { display: false }
            }
          }
        }
      });
    }
  }

  function renderOverviewCharts() {
    if (typeof window.Chart !== 'function') return;

    var pieCanvas = document.getElementById('adminFundsPie');
    var barCanvas = document.getElementById('adminRequestsBar');
    if (!pieCanvas || !barCanvas) return;

    if (adminPieChart) {
      adminPieChart.destroy();
      adminPieChart = null;
    }
    if (adminBarChart) {
      adminBarChart.destroy();
      adminBarChart = null;
    }

    var isDark = document.documentElement.classList.contains('dark');
    var legendColor = isDark ? '#F1F5F9' : '#0A192F';
    var tickMuted = isDark ? '#CBD5E1' : '#475569';
    var gridColor = isDark ? 'rgba(148, 163, 184, 0.2)' : '#E2E8F0';
    var pieBorder = isDark ? '#0F1C33' : '#FFFFFF';

    var invTotal = state.investments.reduce(function (acc, i) { return acc + Number(i.amount || 0); }, 0);
    var savTotal = state.savings.reduce(function (acc, s) { return acc + Number(s.balance || 0); }, 0);
    var loanTotal = state.loans.reduce(function (acc, l) { return acc + Number(l.amount || 0); }, 0);
    var cycleTotal = state.memberCycles.reduce(function (acc, c) { return acc + Number(c.contribution || 0); }, 0);

    var hasFunds = invTotal > 0 || savTotal > 0 || loanTotal > 0 || cycleTotal > 0;
    adminPieChart = new window.Chart(pieCanvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: hasFunds
          ? ['Client Investments', 'Savings Deposits', 'Client Loans', 'Cycle Contributions']
          : ['No Financial Balances Recorded'],
        datasets: [{
          data: hasFunds ? [invTotal, savTotal, loanTotal, cycleTotal] : [1],
          backgroundColor: hasFunds ? ['#2563EB', '#10B981', '#F59E0B', '#0EA5E9'] : [isDark ? '#334155' : '#CBD5E1'],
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

    var pendingCounts = { investment: 0, savings: 0, cycle: 0, loan: 0 };
    var reviewedCounts = { investment: 0, savings: 0, cycle: 0, loan: 0 };
    state.requests.forEach(function (r) {
      var key = String(r.request_type || '').toLowerCase();
      if (!(key in pendingCounts)) {
        if (key.indexOf('invest') !== -1) key = 'investment';
        else if (key.indexOf('sav') !== -1 || key.indexOf('withdraw') !== -1) key = 'savings';
        else if (key.indexOf('cyc') !== -1) key = 'cycle';
        else if (key.indexOf('loan') !== -1) key = 'loan';
        else return;
      }
      if (String(r.status || '').toLowerCase() === 'pending') pendingCounts[key] += 1;
      else reviewedCounts[key] += 1;
    });

    adminBarChart = new window.Chart(barCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ['Investments', 'Savings', 'Cycles', 'Loans'],
        datasets: [
          {
            label: 'Pending Review',
            data: [pendingCounts.investment, pendingCounts.savings, pendingCounts.cycle, pendingCounts.loan],
            backgroundColor: '#F59E0B',
            borderRadius: 6
          },
          {
            label: 'Reviewed / Processed',
            data: [reviewedCounts.investment, reviewedCounts.savings, reviewedCounts.cycle, reviewedCounts.loan],
            backgroundColor: '#2563EB',
            borderRadius: 6
          }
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
            ticks: { stepSize: 1, precision: 0, color: tickMuted, font: { size: 11 } },
            grid: { color: gridColor }
          },
          x: {
            ticks: { color: legendColor, font: { size: 11, weight: '600' } },
            grid: { display: false }
          }
        }
      }
    });
  }

  function renderDbConnectionBadge() {
    var badge = document.getElementById('dbConnectionBadge');
    if (!badge) return;
    var mode = String(state.databaseMode || 'sqlite').toLowerCase();
    if (mode === 'postgres') {
      badge.className = 'countdown-text countdown-ok';
      badge.textContent = 'Connected Live to Cloud PostgreSQL';
    } else if (window.location.protocol !== 'file:') {
      badge.className = 'countdown-text countdown-danger';
      badge.textContent = 'Server Not Linked to Cloud PostgreSQL (Configure DATABASE_URL)';
    } else {
      badge.className = 'countdown-text countdown-neutral';
      badge.textContent = 'Offline Workspace Mode';
    }
  }

  // Render All Sections
  function renderOverview() {
    document.getElementById('ovMembersCount').textContent = String(state.members.length);
    document.getElementById('ovPlansCount').textContent = String(state.plans.length);
    document.getElementById('ovCyclesCount').textContent = String(state.publicCycles.length);
    var pendingReqs = state.requests.filter(function (r) { return r.status === 'pending'; }).length;
    var pendingExits = (state.cycleExitRequests || []).filter(function (e) { return e.status === 'pending'; }).length;
    document.getElementById('ovPendingReqCount').textContent = String(pendingReqs + pendingExits);

    var exitAlertWrap = document.getElementById('ovExitAlertWrap');
    if (exitAlertWrap) {
      if (pendingExits > 0) {
        exitAlertWrap.innerHTML =
          '<div class="alert-box alert-info" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">' +
            '<span><strong>' + pendingExits + ' Cycle Exit Request' + (pendingExits === 1 ? '' : 's') + '</strong> awaiting admin approval.</span>' +
            '<button type="button" id="ovReviewExitsBtn" class="btn btn-primary btn-sm">Review Cycle Exits</button>' +
          '</div>';
        var revBtn = document.getElementById('ovReviewExitsBtn');
        if (revBtn) {
          revBtn.addEventListener('click', function () {
            var navBtn = document.querySelector('.sidebar-link[data-tab="tab-requests"]');
            if (navBtn) navBtn.click();
          });
        }
      } else {
        exitAlertWrap.innerHTML = '';
      }
    }

    renderDbConnectionBadge();
    renderOverviewCharts();
    if (typeof refreshSecurityAlertsBadgeSilent === 'function') refreshSecurityAlertsBadgeSilent();

    var invBody = document.getElementById('ovRecentInvBody');
    invBody.innerHTML = state.investments.slice(0, 6).map(function (i) {
      return (
        '<tr>' +
          '<td>' + site.escapeHtml(i.member_name) + '</td>' +
          '<td>' + site.escapeHtml(i.plan_name) + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(i.amount) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(site.computeReturnsDate(i)) + '</td>' +
          '<td>' + site.escapeHtml(i.status) + '</td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="5">No client investments yet.</td></tr>';

    var reqBody = document.getElementById('ovRecentReqBody');
    reqBody.innerHTML = state.requests.slice(0, 6).map(function (r) {
      return '<tr><td>' + site.escapeHtml(r.applicant_name) + '</td><td>' + site.escapeHtml(r.request_type) + '</td><td>' + site.escapeHtml(r.status) + '</td><td>' + site.escapeHtml((r.created_at || '').slice(0, 10)) + '</td></tr>';
    }).join('') || '<tr><td colspan="4">No service requests yet.</td></tr>';
  }

  function renderSettings() {
    var s = state.settings || {};
    var map = {
      setCompanyName: 'company_name',
      setSlogan: 'slogan',
      setRegInfo: 'registration_info',
      setAddress: 'address',
      setPhonePrimary: 'phone_primary',
      setPhoneSecondary: 'phone_secondary',
      setWhatsapp: 'whatsapp_number',
      setEmail: 'email',
      setHours: 'working_hours',
      setLogoUrl: 'logo_url',
      setFacebook: 'social_facebook',
      setTiktok: 'social_tiktok',
      setYoutube: 'social_youtube',
      setInstagram: 'social_instagram',
      setStatsMembers: 'stats_members',
      setStatsCapital: 'stats_capital',
      setStatsYears: 'stats_years',
      setStatsHours: 'stats_hours',
      setMission: 'about_mission',
      setVision: 'about_vision',
      setStory: 'about_story',
      setRiskDisclosure: 'risk_disclosure',
      setAgePolicy: 'age_consent_policy',
      setWithdrawalChargePct: 'withdrawal_charge_pct',
      quickTickerInput: 'quick_updates_ticker'
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = s[map[id]] || '';
    });
    setPreviewImg('setLogoPreview', s.logo_url, DEFAULT_LOGO_URL);
  }

  function renderHeroSlides() {
    var tbody = document.getElementById('heroSlidesTableBody');
    tbody.innerHTML = state.heroSlides.map(function (h) {
      return (
        '<tr>' +
          '<td class="tabular-nums">' + site.escapeHtml(h.sort_order) + '</td>' +
          '<td><img src="' + site.escapeHtml(site.assetUrl(h.image_url)) + '" alt="' + site.escapeHtml(h.image_alt) + '" width="72" height="44" referrerpolicy="no-referrer" style="object-fit:cover;border-radius:4px;" /></td>' +
          '<td><strong>' + site.escapeHtml(h.title) + '</strong></td>' +
          '<td>' + site.escapeHtml(h.cta_text) + '</td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-outline btn-sm edit-hero-btn" data-id="' + site.escapeHtml(h.id) + '">Edit</button>' +
            '<button type="button" class="btn btn-danger btn-sm del-hero-btn" data-id="' + site.escapeHtml(h.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="5">No hero slides configured.</td></tr>';

    tbody.querySelectorAll('.edit-hero-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = String(btn.getAttribute('data-id'));
        var item = state.heroSlides.find(function (x) { return String(x.id) === targetId; });
        if (!item) return;
        document.getElementById('heroEditId').value = item.id;
        document.getElementById('heroBadge').value = item.badge_text || '';
        document.getElementById('heroTitle').value = item.title || '';
        document.getElementById('heroSubtitle').value = item.subtitle || '';
        document.getElementById('heroCtaText').value = item.cta_text || '';
        document.getElementById('heroCtaLink').value = item.cta_link || '';
        document.getElementById('heroImageUrl').value = item.image_url || '';
        setPreviewImg('heroImgPreview', item.image_url, 'assets/shimogy/partnership_65dac3a6.jpg');
        document.getElementById('heroImageAlt').value = item.image_alt || '';
        document.getElementById('heroOrder').value = item.sort_order || 1;
        document.getElementById('cancelHeroEditBtn').style.display = 'inline-flex';
      });
    });

    tbody.querySelectorAll('.del-hero-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) {
          btn.dataset.confirmed = '1';
          btn.textContent = 'Confirm?';
          return;
        }
        apiFetch('/api/admin/hero-slides/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Hero slide deleted.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderTestimonials() {
    var tbody = document.getElementById('testimonialsTableBody');
    tbody.innerHTML = state.testimonials.map(function (t) {
      return (
        '<tr>' +
          '<td><img src="' + site.escapeHtml(site.assetUrl(t.photo_url)) + '" alt="' + site.escapeHtml(t.photo_alt) + '" width="44" height="44" referrerpolicy="no-referrer" style="object-fit:cover;border-radius:50%;" /></td>' +
          '<td><strong>' + site.escapeHtml(t.client_name) + '</strong></td>' +
          '<td>' + site.escapeHtml(t.role) + ' · ' + site.escapeHtml(t.location) + '</td>' +
          '<td style="max-width:300px;overflow-wrap:anywhere;word-break:break-word;">' + site.escapeHtml(t.quote) + '</td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-outline btn-sm edit-test-btn" data-id="' + site.escapeHtml(t.id) + '">Edit</button>' +
            '<button type="button" class="btn btn-danger btn-sm del-test-btn" data-id="' + site.escapeHtml(t.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="5">No testimonials added yet.</td></tr>';

    tbody.querySelectorAll('.edit-test-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = String(btn.getAttribute('data-id'));
        var item = state.testimonials.find(function (x) { return String(x.id) === targetId; });
        if (!item) return;
        document.getElementById('testEditId').value = item.id;
        document.getElementById('testClientName').value = item.client_name || '';
        document.getElementById('testRole').value = item.role || '';
        document.getElementById('testLocation').value = item.location || '';
        document.getElementById('testOrder').value = item.sort_order || 1;
        document.getElementById('testPhotoUrl').value = item.photo_url || '';
        setPreviewImg('testPhotoPreview', item.photo_url, 'assets/shimogy/josephine_a1a0850e.jpg');
        document.getElementById('testPhotoAlt').value = item.photo_alt || '';
        document.getElementById('testQuote').value = item.quote || '';
        document.getElementById('cancelTestEditBtn').style.display = 'inline-flex';
      });
    });

    tbody.querySelectorAll('.del-test-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/testimonials/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Testimonial removed.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderPlans() {
    var tbody = document.getElementById('plansTableBody');
    tbody.innerHTML = state.plans.map(function (p) {
      return (
        '<tr>' +
          '<td><strong>' + site.escapeHtml(p.name) + '</strong></td>' +
          '<td class="tabular-nums">' + site.formatUGX(p.price) + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(p.expected_return) + '</td>' +
          '<td>' + site.escapeHtml(p.duration) + '</td>' +
          '<td>' + site.escapeHtml(p.risk) + '</td>' +
          '<td class="tabular-nums">' + site.escapeHtml(p.slots_left) + ' (' + site.escapeHtml(p.status) + ')</td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-outline btn-sm edit-plan-btn" data-id="' + site.escapeHtml(p.id) + '">Edit</button>' +
            '<button type="button" class="btn btn-danger btn-sm del-plan-btn" data-id="' + site.escapeHtml(p.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="7">No public plans yet.</td></tr>';

    tbody.querySelectorAll('.edit-plan-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = String(btn.getAttribute('data-id'));
        var p = state.plans.find(function (x) { return String(x.id) === targetId; });
        if (!p) return;
        document.getElementById('planEditId').value = p.id;
        document.getElementById('planName').value = p.name;
        document.getElementById('planPrice').value = p.price;
        document.getElementById('planReturn').value = p.expected_return;
        var minRetEl = document.getElementById('planMinReturn');
        var maxRetEl = document.getElementById('planMaxReturn');
        if (minRetEl) minRetEl.value = (p.min_return !== undefined && p.min_return !== null && p.min_return !== '') ? p.min_return : '';
        if (maxRetEl) maxRetEl.value = (p.max_return !== undefined && p.max_return !== null && p.max_return !== '') ? p.max_return : '';
        document.getElementById('planDuration').value = p.duration;
        document.getElementById('planRisk').value = p.risk;
        document.getElementById('planSlots').value = p.slots_left;
        document.getElementById('planStatus').value = p.status;
        document.getElementById('planBadge').value = p.badge || '';
        document.getElementById('planImageUrl').value = p.image_url;
        setPreviewImg('planImgPreview', p.image_url, 'assets/shimogy/graph_ddbd7244.jpg');
        document.getElementById('planImageAlt').value = p.image_alt || '';
        document.getElementById('planDescription').value = p.description || '';
        document.getElementById('cancelPlanEditBtn').style.display = 'inline-flex';
      });
    });

    tbody.querySelectorAll('.del-plan-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/plans/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Plan deleted.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderPublicCycles() {
    var tbody = document.getElementById('publicCyclesTableBody');
    tbody.innerHTML = state.publicCycles.map(function (c) {
      return (
        '<tr>' +
          '<td><img src="' + site.escapeHtml(site.assetUrl(c.image_url)) + '" alt="' + site.escapeHtml(c.image_alt || c.name) + '" width="64" height="40" referrerpolicy="no-referrer" style="object-fit:cover;border-radius:4px;" /></td>' +
          '<td><strong>' + site.escapeHtml(c.name) + '</strong></td>' +
          '<td class="tabular-nums">' + site.formatUGX(c.contribution) + '</td>' +
          '<td>' + site.escapeHtml(c.payout_duration) + '</td>' +
          '<td><span class="status-text status-active">Active</span></td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-outline btn-sm edit-pub-cyc-btn" data-id="' + site.escapeHtml(c.id) + '">Edit</button>' +
            '<button type="button" class="btn btn-danger btn-sm del-pub-cyc-btn" data-id="' + site.escapeHtml(c.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="6">No public cycles created yet.</td></tr>';

    tbody.querySelectorAll('.edit-pub-cyc-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = String(btn.getAttribute('data-id'));
        var c = state.publicCycles.find(function (x) { return String(x.id) === targetId; });
        if (!c) return;
        document.getElementById('pubCycleEditId').value = c.id;
        document.getElementById('pubCycleName').value = c.name;
        document.getElementById('pubCycleContrib').value = c.contribution;
        document.getElementById('pubCyclePayout').value = c.payout_duration || 'Monthly';
        document.getElementById('pubCycleImageUrl').value = c.image_url;
        setPreviewImg('pubCycleImgPreview', c.image_url, 'assets/shimogy/partnership_65dac3a6.jpg');
        document.getElementById('pubCycleImageAlt').value = c.image_alt || '';
        document.getElementById('pubCycleDesc').value = c.description || '';
        document.getElementById('cancelPubCycleEditBtn').style.display = 'inline-flex';
      });
    });

    tbody.querySelectorAll('.del-pub-cyc-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/public-cycles/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Public cycle deleted.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderUpdates() {
    var q = ((document.getElementById('updatesSearchInput') || {}).value || '').trim().toLowerCase();
    var cat = ((document.getElementById('updatesCategoryFilter') || {}).value || 'all').toLowerCase();
    var allUpdates = state.updates || [];
    var filtered = allUpdates.filter(function (u) {
      var catOk = cat === 'all' || String(u.category || '').toLowerCase() === cat;
      var qOk = !q || String(u.title || '').toLowerCase().indexOf(q) !== -1 || String(u.excerpt || '').toLowerCase().indexOf(q) !== -1;
      return catOk && qOk;
    });
    var badgeEl = document.getElementById('updCountBadge');
    if (badgeEl) badgeEl.textContent = String(allUpdates.length);
    var metaEl = document.getElementById('updatesCountMeta');
    if (metaEl) metaEl.textContent = filtered.length + ' updates';

    var tbody = document.getElementById('updatesTableBody');
    tbody.innerHTML = filtered.map(function (u) {
      return (
        '<tr>' +
          '<td>' + site.escapeHtml(u.published_date) + '</td>' +
          '<td>' + site.escapeHtml(u.category) + '</td>' +
          '<td><strong>' + site.escapeHtml(u.title) + '</strong></td>' +
          '<td><button type="button" class="btn btn-danger btn-sm del-upd-btn" data-id="' + site.escapeHtml(u.id) + '">Delete</button></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="4">No updates match the current filter.</td></tr>';

    tbody.querySelectorAll('.del-upd-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/updates/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Update removed.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function inspectMemberByPhone(phone, skipScroll) {
    apiFetch('/api/admin/member/' + encodeURIComponent(phone))
      .then(function (data) {
        var m = data.member;
        activateSubtabInContainer(document.getElementById('tab-members'), 'mem-dir-inspector');
        var phEl = document.getElementById('memberInspectorPlaceholder');
        if (phEl) phEl.style.display = 'none';
        var card = document.getElementById('memberInspectorCard');
        card.style.display = 'block';
        document.getElementById('inspectorTitle').textContent = 'Update Client: ' + m.name + ' (' + m.phone + ')';
        document.getElementById('editMemId').value = m.id;
        document.getElementById('editMemName').value = m.name || '';
        document.getElementById('editMemPhone').value = m.phone || '';
        document.getElementById('editMemEmail').value = m.email || '';
        document.getElementById('editMemGroup').value = m.group_name || '';
        document.getElementById('editMemBalance').value = m.balance || 0;
        document.getElementById('editMemInvested').value = m.total_invested || 0;
        document.getElementById('editMemStatus').value = m.status || 'active';
        document.getElementById('editMemNewPass').value = '';

        var invHtml = (m.investments || []).map(function (i) {
          var retDt = site.computeReturnsDate(i);
          var st = String(i.status || 'active').toLowerCase();
          return (
            '<div class="inspector-record-card" data-inv-id="' + site.escapeHtml(i.id) + '">' +
              '<div class="inspector-record-grid">' +
                '<div class="form-field" style="margin-bottom:0;"><label>Plan Name</label><input type="text" class="insp-inv-plan" value="' + site.escapeHtml(i.plan_name || '') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Capital (UGX)</label><input type="number" class="insp-inv-amt" min="0" value="' + site.escapeHtml(i.amount || 0) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Expected Return</label><input type="number" class="insp-inv-ret" min="0" value="' + site.escapeHtml(i.expected_return || 0) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Duration</label><input type="text" class="insp-inv-dur" value="' + site.escapeHtml(i.duration || '60 Days') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Returns Date</label><input type="date" class="insp-inv-date" value="' + site.escapeHtml(retDt) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Status</label>' +
                  '<select class="insp-inv-status">' +
                    '<option value="active"' + (st === 'active' ? ' selected' : '') + '>Active</option>' +
                    '<option value="completed"' + (st === 'completed' ? ' selected' : '') + '>Completed</option>' +
                    '<option value="closed"' + (st === 'closed' ? ' selected' : '') + '>Closed</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +
              '<div class="inspector-record-actions">' +
                '<button type="button" class="btn btn-primary btn-sm insp-inv-save" data-id="' + site.escapeHtml(i.id) + '">Update Investment</button>' +
                '<button type="button" class="btn btn-danger btn-sm insp-inv-del" data-id="' + site.escapeHtml(i.id) + '">Delete</button>' +
              '</div>' +
            '</div>'
          );
        }).join('') || '<p style="font-size:0.86rem;color:var(--text-muted);">No investments recorded for this client.</p>';

        var savHtml = (m.savings || []).map(function (s) {
          var acct = String(s.account_type || 'Current Account');
          var normSt = site.normalizeSavingsStatus(acct, s.status);
          return (
            '<div class="inspector-record-card" data-sav-id="' + site.escapeHtml(s.id) + '">' +
              '<div class="inspector-record-grid">' +
                '<div class="form-field" style="margin-bottom:0;"><label>Account Type</label>' +
                  '<select class="insp-sav-type">' +
                    '<option value="Current Account"' + (acct === 'Current Account' ? ' selected' : '') + '>Current Account</option>' +
                    '<option value="Fixed Account"' + (acct === 'Fixed Account' ? ' selected' : '') + '>Fixed Account</option>' +
                  '</select>' +
                '</div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Balance (UGX)</label><input type="number" class="insp-sav-bal" min="0" value="' + site.escapeHtml(s.balance || 0) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Status (Auto: Fixed=Locked, Current=Available)</label>' +
                  '<select class="insp-sav-status">' +
                    '<option value="Available"' + (normSt === 'Available' ? ' selected' : '') + '>Available</option>' +
                    '<option value="Locked"' + (normSt === 'Locked' ? ' selected' : '') + '>Locked</option>' +
                    '<option value="suspended"' + (normSt === 'suspended' ? ' selected' : '') + '>Suspended</option>' +
                    '<option value="closed"' + (normSt === 'closed' ? ' selected' : '') + '>Closed</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +
              '<div class="inspector-record-actions">' +
                '<button type="button" class="btn btn-primary btn-sm insp-sav-save" data-id="' + site.escapeHtml(s.id) + '">Update Savings</button>' +
                '<button type="button" class="btn btn-danger btn-sm insp-sav-del" data-id="' + site.escapeHtml(s.id) + '">Delete</button>' +
              '</div>' +
            '</div>'
          );
        }).join('') || '<p style="font-size:0.86rem;color:var(--text-muted);">No savings accounts recorded for this client.</p>';

        var loanHtml = (m.loans || []).map(function (l) {
          var cd = site.computeLoanCountdown(l);
          var st = String(l.status || 'active').toLowerCase();
          return (
            '<div class="inspector-record-card" data-loan-id="' + site.escapeHtml(l.id) + '">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">' +
                '<span style="font-size:0.8rem;font-weight:700;color:var(--text-muted);">Daily Countdown:</span>' +
                '<span class="countdown-text countdown-' + cd.tone + '">' + site.escapeHtml(cd.label) + '</span>' +
              '</div>' +
              '<div class="inspector-record-grid">' +
                '<div class="form-field" style="margin-bottom:0;"><label>Loan Amount (UGX)</label><input type="number" class="insp-loan-amt" min="0" value="' + site.escapeHtml(l.amount || 0) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Purpose</label><input type="text" class="insp-loan-purpose" value="' + site.escapeHtml(l.purpose || '') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Duration</label><input type="text" class="insp-loan-dur" value="' + site.escapeHtml(l.duration || '30 days') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Interest Rate</label><input type="text" class="insp-loan-rate" value="' + site.escapeHtml(l.interest_rate || '10%') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Returning Date</label><input type="date" class="insp-loan-date" value="' + site.escapeHtml(cd.returnDate) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Status</label>' +
                  '<select class="insp-loan-status">' +
                    '<option value="active"' + (st === 'active' ? ' selected' : '') + '>Active</option>' +
                    '<option value="pending"' + (st === 'pending' ? ' selected' : '') + '>Pending</option>' +
                    '<option value="paid"' + (st === 'paid' ? ' selected' : '') + '>Paid</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +
              '<div class="inspector-record-actions">' +
                '<button type="button" class="btn btn-primary btn-sm insp-loan-save" data-id="' + site.escapeHtml(l.id) + '">Update Loan</button>' +
                '<button type="button" class="btn btn-danger btn-sm insp-loan-del" data-id="' + site.escapeHtml(l.id) + '">Delete</button>' +
              '</div>' +
            '</div>'
          );
        }).join('') || '<p style="font-size:0.86rem;color:var(--text-muted);">No loans recorded for this client.</p>';

        var cycHtml = (m.cycles || []).map(function (c) {
          var ts = site.computeCycleTurnState(c);
          var cType = ts.cycleType;
          var st = String(c.status || 'active').toLowerCase();
          return (
            '<div class="inspector-record-card" data-cyc-id="' + site.escapeHtml(c.id) + '">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">' +
                '<span class="cycle-turn-main">' + site.escapeHtml(ts.label) + '</span>' +
                '<span class="cycle-turn-sub">' + site.escapeHtml(ts.subLabel) + '</span>' +
              '</div>' +
              '<div class="inspector-record-grid">' +
                '<div class="form-field" style="margin-bottom:0;"><label>Cycle Name</label><input type="text" class="insp-cyc-name" value="' + site.escapeHtml(c.cycle_name || '') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Contribution (UGX)</label><input type="number" class="insp-cyc-contrib" min="0" value="' + site.escapeHtml(c.contribution || 0) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Pay Out Duration</label><input type="text" class="insp-cyc-payout" value="' + site.escapeHtml(c.payout_duration || 'Weekly') + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Clients Count</label><input type="number" class="insp-cyc-total" min="2" value="' + site.escapeHtml(c.number_of_members || 10) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>My Cycle Number</label><input type="number" class="insp-cyc-num" min="1" value="' + site.escapeHtml(c.cycle_number || 1) + '" /></div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Cycle Type</label>' +
                  '<select class="insp-cyc-type">' +
                    '<option value="public"' + (cType === 'public' ? ' selected' : '') + '>Public Cycle</option>' +
                    '<option value="custom"' + (cType === 'custom' ? ' selected' : '') + '>Custom Cycle</option>' +
                  '</select>' +
                '</div>' +
                '<div class="form-field" style="margin-bottom:0;"><label>Status</label>' +
                  '<select class="insp-cyc-status">' +
                    '<option value="active"' + (st === 'active' ? ' selected' : '') + '>Active</option>' +
                    '<option value="exit_pending"' + (st === 'exit_pending' ? ' selected' : '') + '>Exit Pending Approval</option>' +
                    '<option value="exited"' + (st === 'exited' ? ' selected' : '') + '>Exited</option>' +
                    '<option value="stopped"' + (st === 'stopped' ? ' selected' : '') + '>Stopped</option>' +
                    '<option value="completed"' + (st === 'completed' ? ' selected' : '') + '>Completed</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +
              '<div class="inspector-record-actions">' +
                '<button type="button" class="btn btn-primary btn-sm insp-cyc-save" data-id="' + site.escapeHtml(c.id) + '">Update Cycle</button>' +
                '<button type="button" class="btn btn-danger btn-sm insp-cyc-del" data-id="' + site.escapeHtml(c.id) + '">Delete</button>' +
              '</div>' +
            '</div>'
          );
        }).join('') || '<p style="font-size:0.86rem;color:var(--text-muted);">No savings cycles recorded for this client.</p>';

        var auditWrap = document.getElementById('inspectorPasswordAudit');
        if (auditWrap) {
          var lastUpdated = m.password_updated_at ? String(m.password_updated_at).replace('T', ' ').slice(0, 16) : 'Initial setup';
          var changedBy = m.password_changed_by || 'Admin';
          var changesList = Array.isArray(m.password_changes) ? m.password_changes : [];
          var changesRows = changesList.map(function (pc) {
            return (
              '<tr>' +
                '<td class="font-mono-num">' + site.escapeHtml(String(pc.changed_at || '').replace('T', ' ').slice(0, 16)) + '</td>' +
                '<td><span class="status-text ' + (String(pc.changed_by || '').toLowerCase() === 'client' ? 'status-pending' : 'status-active') + '">' + site.escapeHtml(pc.changed_by || 'Admin') + '</span></td>' +
                '<td>' + site.escapeHtml(pc.change_note || 'Password updated') + '</td>' +
              '</tr>'
            );
          }).join('') || '<tr><td colspan="3">No recorded password changes yet.</td></tr>';
          auditWrap.innerHTML =
            '<div class="inspector-section-block">' +
              '<h4>Password &amp; Security Activity</h4>' +
              '<p style="font-size:0.86rem;color:var(--text-muted);margin-bottom:10px;">Last password update: <strong>' + site.escapeHtml(lastUpdated) + '</strong> · By: <strong>' + site.escapeHtml(changedBy) + '</strong></p>' +
              '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date / Time</th><th>Changed By</th><th>Details</th></tr></thead><tbody>' + changesRows + '</tbody></table></div>' +
            '</div>';
        }

        var wrap = document.getElementById('inspectorLedgers');
        wrap.innerHTML =
          '<div class="inspector-section-block"><h4>Update Client Investments (' + (m.investments || []).length + ')</h4>' + invHtml + '</div>' +
          '<div class="inspector-section-block"><h4>Update Client Savings (' + (m.savings || []).length + ')</h4>' + savHtml + '</div>' +
          '<div class="inspector-section-block"><h4>Update Client Loans (' + (m.loans || []).length + ')</h4>' + loanHtml + '</div>' +
          '<div class="inspector-section-block"><h4>Update Client Cycles (' + (m.cycles || []).length + ')</h4>' + cycHtml + '</div>';

        // Bind Update / Delete handlers for client ledgers
        var reloadInspector = function (msg) {
          showToast(msg, false);
          loadOverview();
          inspectMemberByPhone(m.phone, true);
        };

        wrap.querySelectorAll('.insp-inv-save').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var row = btn.closest('.inspector-record-card');
            apiFetch('/api/admin/investments/' + encodeURIComponent(btn.getAttribute('data-id')), {
              method: 'PUT',
              body: JSON.stringify({
                plan_name: row.querySelector('.insp-inv-plan').value.trim(),
                amount: Number(row.querySelector('.insp-inv-amt').value || 0),
                expected_return: Number(row.querySelector('.insp-inv-ret').value || 0),
                duration: row.querySelector('.insp-inv-dur').value.trim(),
                returns_date: row.querySelector('.insp-inv-date').value,
                status: row.querySelector('.insp-inv-status').value
              })
            }).then(function () { reloadInspector('Client investment updated.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });
        wrap.querySelectorAll('.insp-inv-del').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
            apiFetch('/api/admin/investments/' + encodeURIComponent(btn.getAttribute('data-id')), { method: 'DELETE' })
              .then(function () { reloadInspector('Investment deleted.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });

        wrap.querySelectorAll('.insp-sav-save').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var row = btn.closest('.inspector-record-card');
            var acctType = row.querySelector('.insp-sav-type').value;
            var reqStatus = row.querySelector('.insp-sav-status').value;
            apiFetch('/api/admin/savings/' + encodeURIComponent(btn.getAttribute('data-id')), {
              method: 'PUT',
              body: JSON.stringify({
                account_type: acctType,
                balance: Number(row.querySelector('.insp-sav-bal').value || 0),
                status: site.normalizeSavingsStatus(acctType, reqStatus)
              })
            }).then(function () { reloadInspector('Client savings account updated.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });
        wrap.querySelectorAll('.insp-sav-del').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
            apiFetch('/api/admin/savings/' + encodeURIComponent(btn.getAttribute('data-id')), { method: 'DELETE' })
              .then(function () { reloadInspector('Savings account deleted.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });

        wrap.querySelectorAll('.insp-loan-save').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var row = btn.closest('.inspector-record-card');
            apiFetch('/api/admin/loans/' + encodeURIComponent(btn.getAttribute('data-id')), {
              method: 'PUT',
              body: JSON.stringify({
                amount: Number(row.querySelector('.insp-loan-amt').value || 0),
                purpose: row.querySelector('.insp-loan-purpose').value.trim(),
                duration: row.querySelector('.insp-loan-dur').value.trim(),
                interest_rate: row.querySelector('.insp-loan-rate').value.trim(),
                return_date: row.querySelector('.insp-loan-date').value,
                status: row.querySelector('.insp-loan-status').value
              })
            }).then(function () { reloadInspector('Client loan & countdown updated.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });
        wrap.querySelectorAll('.insp-loan-del').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
            apiFetch('/api/admin/loans/' + encodeURIComponent(btn.getAttribute('data-id')), { method: 'DELETE' })
              .then(function () { reloadInspector('Loan deleted.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });

        wrap.querySelectorAll('.insp-cyc-save').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var row = btn.closest('.inspector-record-card');
            apiFetch('/api/admin/member-cycles/' + encodeURIComponent(btn.getAttribute('data-id')), {
              method: 'PUT',
              body: JSON.stringify({
                cycle_name: row.querySelector('.insp-cyc-name').value.trim(),
                contribution: Number(row.querySelector('.insp-cyc-contrib').value || 0),
                payout_duration: row.querySelector('.insp-cyc-payout').value.trim(),
                number_of_members: Number(row.querySelector('.insp-cyc-total').value || 10),
                cycle_number: Number(row.querySelector('.insp-cyc-num').value || 1),
                cycle_type: row.querySelector('.insp-cyc-type').value,
                status: row.querySelector('.insp-cyc-status').value
              })
            }).then(function () { reloadInspector('Client cycle & turn number updated.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });
        wrap.querySelectorAll('.insp-cyc-del').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
            apiFetch('/api/admin/member-cycles/' + encodeURIComponent(btn.getAttribute('data-id')), { method: 'DELETE' })
              .then(function () { reloadInspector('Cycle deleted.'); })
              .catch(function (err) { showToast(err.message, true); });
          });
        });

        if (!skipScroll) {
          card.scrollIntoView({ behavior: 'smooth' });
        }
      })
      .catch(function (e) { showToast(e.message, true); });
  }

  function renderMembers(filterText) {
    var q = String(filterText || '').trim().toLowerCase();
    var list = !q ? state.members : state.members.filter(function (m) {
      return (
        String(m.name || '').toLowerCase().includes(q) ||
        String(m.phone || '').toLowerCase().includes(q) ||
        String(m.email || '').toLowerCase().includes(q)
      );
    });
    var dirMemCount = document.getElementById('dirMemCount');
    if (dirMemCount) dirMemCount.textContent = String((state.members || []).length);
    var tbody = document.getElementById('membersTableBody');
    tbody.innerHTML = list.map(function (m) {
      var passInfo = m.password_updated_at
        ? String(m.password_updated_at).replace('T', ' ').slice(0, 16) + ' (' + (m.password_changed_by || 'Admin') + ')'
        : 'Initial setup';
      return (
        '<tr>' +
          '<td><strong>' + site.escapeHtml(m.name) + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(m.phone) + '</td>' +
          '<td>' + site.escapeHtml(m.email || '--') + '</td>' +
          '<td>' + site.escapeHtml(m.group_name || '--') + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(m.balance) + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(m.total_invested) + '</td>' +
          '<td style="font-size:0.82rem;">' + site.escapeHtml(passInfo) + '</td>' +
          '<td>' + site.escapeHtml(m.status) + '</td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-outline btn-sm inspect-mem-btn" data-phone="' + site.escapeHtml(m.phone || m.email) + '">Update Client</button>' +
            '<button type="button" class="btn btn-outline btn-sm reset-mem-pass-btn" data-id="' + site.escapeHtml(m.id) + '" data-name="' + site.escapeHtml(m.name || '') + '" data-phone="' + site.escapeHtml(m.phone || '') + '" data-email="' + site.escapeHtml(m.email || '') + '">Reset Pass</button>' +
            '<button type="button" class="btn btn-danger btn-sm del-mem-btn" data-id="' + site.escapeHtml(m.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="9">No matching clients found.</td></tr>';

    tbody.querySelectorAll('.inspect-mem-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        inspectMemberByPhone(btn.getAttribute('data-phone'));
      });
    });

    tbody.querySelectorAll('.reset-mem-pass-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openTargetResetModal('member', {
          id: btn.getAttribute('data-id'),
          name: btn.getAttribute('data-name'),
          phone: btn.getAttribute('data-phone'),
          email: btn.getAttribute('data-email')
        });
      });
    });

    tbody.querySelectorAll('.del-mem-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/members/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Client and all linked records deleted.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderPasswordChanges() {
    var tbody = document.getElementById('passwordChangesTableBody');
    if (!tbody) return;
    var list = state.passwordChanges || [];
    var pwdCountEl = document.getElementById('dirPwdCount');
    if (pwdCountEl) pwdCountEl.textContent = String(list.length);
    tbody.innerHTML = list.map(function (pc) {
      var by = String(pc.changed_by || 'Admin');
      var badgeCls = by.toLowerCase() === 'client' ? 'status-pending' : 'status-active';
      return (
        '<tr>' +
          '<td class="font-mono-num">' + site.escapeHtml(String(pc.changed_at || '').replace('T', ' ').slice(0, 16)) + '</td>' +
          '<td><strong>' + site.escapeHtml(pc.member_name || '--') + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(pc.member_phone || '--') + '</td>' +
          '<td>' + site.escapeHtml(pc.member_email || '--') + '</td>' +
          '<td><span class="status-text ' + badgeCls + '">' + site.escapeHtml(by) + '</span></td>' +
          '<td style="font-size:0.84rem;">' + site.escapeHtml(pc.change_note || 'Password updated') + '</td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="6">No client password changes recorded yet.</td></tr>';
  }

  function renderAdminLoans() {
    var q = ((document.getElementById('adminLoansSearchInput') || {}).value || '').trim().toLowerCase();
    var stFilter = ((document.getElementById('adminLoansStatusFilter') || {}).value || 'all').toLowerCase();
    var allLoans = state.loans || [];
    var filtered = allLoans.filter(function (l) {
      var stOk = stFilter === 'all' || String(l.status || 'active').toLowerCase() === stFilter;
      var qOk = !q ||
        String(l.member_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(l.member_phone || '').toLowerCase().indexOf(q) !== -1 ||
        String(l.purpose || '').toLowerCase().indexOf(q) !== -1;
      return stOk && qOk;
    });
    var badgeEl = document.getElementById('finLoansCountBadge');
    if (badgeEl) badgeEl.textContent = String(allLoans.length);
    var metaEl = document.getElementById('adminLoansCountMeta');
    if (metaEl) metaEl.textContent = filtered.length + ' loans';

    var tbody = document.getElementById('adminLoansTableBody');
    tbody.innerHTML = filtered.map(function (l) {
      var cd = site.computeLoanCountdown(l);
      var stLower = String(l.status || 'active').toLowerCase();
      var isSettled = stLower === 'paid' || stLower === 'settled' || stLower === 'closed';
      return (
        '<tr>' +
          '<td>' + site.escapeHtml(l.member_name) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(l.member_phone) + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(l.amount) + '</td>' +
          '<td>' + site.escapeHtml(l.duration) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(cd.returnDate || '--') + '</td>' +
          '<td><span class="countdown-text countdown-' + cd.tone + '">' + site.escapeHtml(cd.label) + '</span></td>' +
          '<td>' + site.escapeHtml(l.status) + '</td>' +
          '<td><div class="table-actions">' +
            (isSettled ? '' : '<button type="button" class="btn btn-accent btn-sm remind-loan-btn" data-id="' + site.escapeHtml(l.id) + '">Send Remind</button>') +
            '<button type="button" class="btn btn-outline btn-sm mark-loan-paid-btn" data-id="' + site.escapeHtml(l.id) + '">Mark Paid</button>' +
            '<button type="button" class="btn btn-danger btn-sm del-loan-btn" data-id="' + site.escapeHtml(l.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="8">No client loans match the filter.</td></tr>';

    tbody.querySelectorAll('.remind-loan-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        apiFetch('/api/admin/loans/' + btn.getAttribute('data-id') + '/remind', { method: 'POST' })
          .then(function (res) {
            showToast((res && res.message) || 'Loan reminder sent to client device & portal.', false);
          })
          .catch(function (e) { showToast(e.message, true); })
          .finally(function () { btn.disabled = false; });
      });
    });

    tbody.querySelectorAll('.mark-loan-paid-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        apiFetch('/api/admin/loans/' + btn.getAttribute('data-id'), {
          method: 'PUT',
          body: JSON.stringify({ status: 'paid' })
        }).then(function () { showToast('Loan marked as paid.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });

    tbody.querySelectorAll('.del-loan-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/loans/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Loan deleted.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderRequests() {
    var q = ((document.getElementById('reqSearchInput') || {}).value || '').trim().toLowerCase();
    var stFilter = ((document.getElementById('reqStatusFilter') || {}).value || 'all').toLowerCase();
    var allReqs = state.requests || [];
    var filtered = allReqs.filter(function (r) {
      var stOk = stFilter === 'all' || String(r.status || 'pending').toLowerCase() === stFilter;
      var qOk = !q ||
        String(r.applicant_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.applicant_phone || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.request_type || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.details_json || '').toLowerCase().indexOf(q) !== -1;
      return stOk && qOk;
    });
    var srvBadge = document.getElementById('reqServiceCountBadge');
    if (srvBadge) srvBadge.textContent = String(allReqs.length);
    var exitBadge = document.getElementById('reqExitCountBadge');
    if (exitBadge) exitBadge.textContent = String((state.cycleExitRequests || []).length);
    var metaEl = document.getElementById('reqCountMeta');
    if (metaEl) metaEl.textContent = filtered.length + ' requests';

    var tbody = document.getElementById('requestsTableBody');
    tbody.innerHTML = filtered.map(function (r) {
      return (
        '<tr>' +
          '<td class="tabular-nums">#' + site.escapeHtml(r.id) + '</td>' +
          '<td>' + site.escapeHtml(r.request_type) + '</td>' +
          '<td><strong>' + site.escapeHtml(r.applicant_name) + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.applicant_phone) + '</td>' +
          '<td style="max-width:260px;font-size:0.82rem;overflow-wrap:anywhere;word-break:break-word;">' + site.escapeHtml(r.details_json) + '</td>' +
          '<td>' + (r.age_confirmed ? 'Confirmed' : 'Pending') + (r.guardian_name ? ' (Guardian: ' + site.escapeHtml(r.guardian_name) + ')' : '') + '</td>' +
          '<td>' + statusTagHtml(r.status) + '</td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-primary btn-sm req-route-tx-btn" data-id="' + site.escapeHtml(r.id) + '">Route &rarr; Tx</button>' +
            '<button type="button" class="btn btn-accent btn-sm req-route-acc-btn" data-id="' + site.escapeHtml(r.id) + '">Route &rarr; Open Account</button>' +
            '<button type="button" class="btn btn-outline btn-sm req-approve-btn" data-id="' + site.escapeHtml(r.id) + '">Mark Reviewed</button>' +
            '<button type="button" class="btn btn-danger btn-sm req-del-btn" data-id="' + site.escapeHtml(r.id) + '">Delete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="8">No service requests match the current filter.</td></tr>';

    tbody.querySelectorAll('.req-route-tx-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var reqId = btn.getAttribute('data-id');
        var reqObj = (state.requests || []).find(function (x) { return String(x.id) === String(reqId); });
        var parsedAmount = 0;
        if (reqObj && reqObj.details_json) {
          try {
            var dObj = typeof reqObj.details_json === 'string' ? JSON.parse(reqObj.details_json) : reqObj.details_json;
            var cand = dObj && (dObj.amount || dObj.requested_amount || dObj.capital || dObj.contribution || dObj.loan_amount || dObj.value);
            if (cand !== undefined && cand !== null) {
              var num = Number(String(cand).replace(/[^\d.]/g, ''));
              if (isFinite(num) && num > 0) parsedAmount = num;
            }
          } catch (_e) {
            var mAmt = String(reqObj.details_json).match(/"?(?:amount|requested_amount|capital|loan_amount|contribution)"?\s*[:=]\s*"?([0-9,]+(?:\.[0-9]+)?)/i);
            if (mAmt && mAmt[1]) {
              var num2 = Number(mAmt[1].replace(/,/g, ''));
              if (isFinite(num2) && num2 > 0) parsedAmount = num2;
            }
          }
        }
        if (!parsedAmount || parsedAmount <= 0) {
          showToast('Missing valid amount on this request. Please verify the exact UGX figure before routing.', true);
          return;
        }
        btn.disabled = true;
        apiFetch('/api/staff/service-requests/' + encodeURIComponent(reqId) + '/route', {
          method: 'POST',
          body: JSON.stringify({ route_to: 'transaction', amount: parsedAmount })
        })
          .then(function (res) {
            var code = (res && res.record && res.record.request_code) || '';
            showToast('Routed UGX ' + Math.round(parsedAmount).toLocaleString('en-US') + ' into Transaction Requests' + (code ? ' (' + code + ')' : '') + ' for Manager Review.', false);
            loadOverview();
          })
          .catch(function (e) { showToast(e.message, true); })
          .finally(function () { btn.disabled = false; });
      });
    });

    tbody.querySelectorAll('.req-route-acc-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        apiFetch('/api/staff/service-requests/' + encodeURIComponent(btn.getAttribute('data-id')) + '/route', {
          method: 'POST',
          body: JSON.stringify({ route_to: 'account' })
        })
          .then(function (res) {
            var code = (res && res.record && res.record.application_code) || '';
            showToast('Routed into Open Member Account Draft' + (code ? ' (' + code + ')' : '') + '.', false);
            loadOverview();
          })
          .catch(function (e) { showToast(e.message, true); })
          .finally(function () { btn.disabled = false; });
      });
    });

    tbody.querySelectorAll('.req-approve-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        apiFetch('/api/admin/requests/' + btn.getAttribute('data-id'), {
          method: 'PUT',
          body: JSON.stringify({ status: 'reviewed' })
        }).then(function () { showToast('Request marked reviewed.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });

    tbody.querySelectorAll('.req-del-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
        apiFetch('/api/admin/requests/' + btn.getAttribute('data-id'), { method: 'DELETE' })
          .then(function () { showToast('Service request deleted.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function renderCycleExitRequests() {
    var tbody = document.getElementById('cycleExitRequestsTableBody');
    if (!tbody) return;
    var list = state.cycleExitRequests || [];
    tbody.innerHTML = list.map(function (ex) {
      var st = String(ex.status || 'pending').toLowerCase();
      var actionsHtml = st === 'pending'
        ? '<div class="table-actions">' +
            '<button type="button" class="btn btn-primary btn-sm exit-approve-btn" data-id="' + site.escapeHtml(ex.id) + '">Accept Exit</button>' +
            '<button type="button" class="btn btn-danger btn-sm exit-decline-btn" data-id="' + site.escapeHtml(ex.id) + '">Decline</button>' +
          '</div>'
        : '<span style="color:var(--text-muted);font-size:0.82rem;">Processed ' + site.escapeHtml(String(ex.processed_at || '').slice(0, 10)) + '</span>';

      return (
        '<tr>' +
          '<td class="tabular-nums">#' + site.escapeHtml(ex.id) + '</td>' +
          '<td><strong>' + site.escapeHtml(ex.member_name) + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(ex.member_phone) + '</td>' +
          '<td><strong>' + site.escapeHtml(ex.cycle_name) + '</strong></td>' +
          '<td>' + site.escapeHtml(String(ex.cycle_type || 'public').toUpperCase()) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(String(ex.created_at || '').slice(0, 16)) + '</td>' +
          '<td><span class="status-text ' + (st === 'approved' ? 'status-active' : (st === 'pending' ? 'status-pending' : 'status-closed')) + '">' + site.escapeHtml(st) + '</span></td>' +
          '<td>' + actionsHtml + '</td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="8">No cycle exit requests submitted yet.</td></tr>';

    tbody.querySelectorAll('.exit-approve-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) {
          btn.dataset.confirmed = '1';
          btn.textContent = 'Confirm Accept?';
          return;
        }
        btn.disabled = true;
        apiFetch('/api/admin/cycle-exit-requests/' + encodeURIComponent(btn.getAttribute('data-id')) + '/process', {
          method: 'POST',
          body: JSON.stringify({ action: 'approve' })
        })
          .then(function () {
            showToast('Cycle exit accepted. Other clients in this cycle have been notified.', false);
            loadOverview();
          })
          .catch(function (e) {
            btn.disabled = false;
            showToast(e.message, true);
          });
      });
    });

    tbody.querySelectorAll('.exit-decline-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) {
          btn.dataset.confirmed = '1';
          btn.textContent = 'Confirm Decline?';
          return;
        }
        btn.disabled = true;
        apiFetch('/api/admin/cycle-exit-requests/' + encodeURIComponent(btn.getAttribute('data-id')) + '/process', {
          method: 'POST',
          body: JSON.stringify({ action: 'decline' })
        })
          .then(function () {
            showToast('Cycle exit request declined and cycle restored to active.', false);
            loadOverview();
          })
          .catch(function (e) {
            btn.disabled = false;
            showToast(e.message, true);
          });
      });
    });
  }

  function renderDeletionRequests() {
    var tbody = document.getElementById('deletionTableBody');
    tbody.innerHTML = state.deletionRequests.map(function (d) {
      return (
        '<tr>' +
          '<td class="tabular-nums">#' + site.escapeHtml(d.id) + '</td>' +
          '<td>' + site.escapeHtml(d.full_name) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(d.phone) + '</td>' +
          '<td>' + site.escapeHtml(d.email || '--') + '</td>' +
          '<td style="max-width:240px;overflow-wrap:anywhere;word-break:break-word;">' + site.escapeHtml(d.reason || '--') + '</td>' +
          '<td>' + site.escapeHtml(d.status) + '</td>' +
          '<td><div class="table-actions">' +
            '<button type="button" class="btn btn-danger btn-sm del-purge-btn" data-id="' + site.escapeHtml(d.id) + '">Purge Client Data</button>' +
            '<button type="button" class="btn btn-outline btn-sm del-complete-btn" data-id="' + site.escapeHtml(d.id) + '">Complete</button>' +
          '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="7">No data deletion requests logged.</td></tr>';

    tbody.querySelectorAll('.del-purge-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm Purge?'; return; }
        apiFetch('/api/admin/deletion-requests/' + btn.getAttribute('data-id') + '/process', {
          method: 'POST',
          body: JSON.stringify({ action: 'purge' })
        }).then(function () { showToast('Client records purged and request completed.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });

    tbody.querySelectorAll('.del-complete-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        apiFetch('/api/admin/deletion-requests/' + btn.getAttribute('data-id') + '/process', {
          method: 'POST',
          body: JSON.stringify({ action: 'complete' })
        }).then(function () { showToast('Deletion request marked completed.', false); loadOverview(); })
          .catch(function (e) { showToast(e.message, true); });
      });
    });
  }

  function loadOverview(isInteractiveLogin) {
    return apiFetch('/api/staff/dashboard')
      .then(function (staffData) {
        state.staffUser = staffData.staffUser || { role: 'operations', name: 'Staff', staff_code: 'STF' };
        state.kpis = staffData.kpis || {};
        state.channelReconciliation = staffData.channelReconciliation || {};
        state.servicesCatalogue = staffData.servicesCatalogue || [];
        state.routingRules = staffData.routingRules || [];
        state.members = staffData.members || [];
        state.accounts = staffData.accounts || [];
        state.accountApplications = staffData.accountApplications || [];
        state.transactionRequests = staffData.transactionRequests || [];
        state.financeExecutions = staffData.financeExecutions || [];
        state.ledgerEntries = staffData.ledgerEntries || [];
        state.receipts = staffData.receipts || [];
        state.reversals = staffData.reversals || [];
        state.advisoryEnquiries = staffData.advisoryEnquiries || [];
        state.commConsent = staffData.commConsent || [];
        state.templates = staffData.templates || [];
        state.campaigns = staffData.campaigns || [];
        state.deliveries = staffData.deliveries || [];
        state.auditEvents = staffData.auditEvents || [];
        state.boardRoomMessages = staffData.boardRoomMessages || [];
        state.staffUsers = staffData.staffUsers || [];
        state.backupStatus = staffData.backupStatus || null;
        state.onlineStaffUsers = staffData.onlineStaffUsers || [];
        state.clientChatUnreadCount = Number(staffData.clientChatUnreadCount || 0);
        state.scheduledAppointments = staffData.scheduledAppointments || [];
        state.internalExpenses = staffData.internalExpenses || [];
        state.staffTasks = staffData.staffTasks || [];
        state.opsLimits = staffData.opsLimits || state.opsLimits || { finance_simple_tx_limit: 1000000, manager_expense_limit: 1000000 };

        document.getElementById('adminLoginView').style.display = 'none';
        document.getElementById('adminWorkspaceView').style.display = 'flex';

        applyRoleAccess();
        if (typeof window._renderShimogyV2All === 'function') {
          window._renderShimogyV2All();
        }
        renderStaffOnlineList();
        updateClientInboxBadge(state.clientChatUnreadCount);
        connectStaffWebSocket();
        if (canAccessClientChat(state.staffUser.role)) {
          loadClientChatThreads();
        }
        loadStaffGroupChat(activeStaffChannel);

        if (site && typeof site.observeReveals === 'function') {
          site.observeReveals(document.getElementById('adminMain'));
        }
        if (window.ShimogyPWA && typeof window.ShimogyPWA.emitLiveRefreshHint === 'function') {
          window.ShimogyPWA.emitLiveRefreshHint('staff-sync');
        }

        var roleNow = normalizeRole(state.staffUser.role || 'operations');
        var isAdminNow = isMdAdmin(state.staffUser.role);
        var needsOverview = isAdminNow || roleNow === 'tech_market' || roleNow === 'operations' || roleNow === 'manager';
        if (needsOverview) {
          return apiFetch('/api/admin/overview')
            .then(function (data) {
              if (!data) return true;
              var prevMembers = state.members || [];
              var prevAccounts = state.accounts || [];
              state = Object.assign(state, data);
              if ((!data.members || !data.members.length) && prevMembers.length) {
                state.members = prevMembers;
              }
              if ((!data.accounts || !data.accounts.length) && prevAccounts.length) {
                state.accounts = prevAccounts;
              }
              if (isAdminNow) renderOverview();
              if (isAdminNow || roleNow === 'tech_market') {
                renderSettings();
                renderHeroSlides();
                renderTestimonials();
                renderUpdates();
              }
              if (isAdminNow || roleNow === 'tech_market' || roleNow === 'operations' || roleNow === 'manager') {
                renderPlans();
                renderPublicCycles();
              }
              if (isAdminNow || roleNow === 'operations' || roleNow === 'manager') {
                renderRequests();
              }
              if (isAdminNow) {
                renderMembers((document.getElementById('memberSearchInput') || {}).value || '');
                renderPasswordChanges();
                renderAdminLoans();
                renderCycleExitRequests();
                renderDeletionRequests();
              }
              if (typeof window._renderShimogyV2All === 'function') {
                window._renderShimogyV2All();
              }
              if (!isAdminNow) return true;
              return apiFetch('/api/admin/me').then(function (me) {
                if (me && me.admin) {
                  state.currentAdminEmail = me.admin.email || '';
                  var secEmailEl = document.getElementById('secAdminEmail');
                  if (secEmailEl) {
                    secEmailEl.value = state.currentAdminEmail;
                    delete secEmailEl.dataset.userEdited;
                  }
                  var secNoteEl = document.getElementById('secCurrentAdminNote');
                  if (secNoteEl) {
                    secNoteEl.textContent = 'Currently signed in as: ' + (state.currentAdminEmail || 'Administrator');
                  }
                }
                return loadAuthorizedAdmins();
              }).then(function () { return true; });
            })
            .catch(function (ovErr) {
              if (ovErr && ovErr.status !== 401 && ovErr.status !== 403) {
                showToast((ovErr && ovErr.message) || 'Partial dashboard sync warning. Some records could not be loaded.', true);
              }
              return true;
            });
        }
        return true;
      })
      .catch(function (err) {
        if (!err || err.status === 401 || err.status === 403 || !isInteractiveLogin) {
          setToken('');
          setRefreshToken('');
          state.staffUser = null;
          state.currentAdminEmail = '';
          disconnectStaffWebSocket();
          document.getElementById('adminLoginView').style.display = 'flex';
          document.getElementById('adminWorkspaceView').style.display = 'none';
        }
        if (isInteractiveLogin) {
          var fb = document.getElementById('adminLoginFeedback');
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Unable to open dashboard.') + '</div>';
        }
        return false;
      });
  }

  var togglePassBtn = document.getElementById('toggleAdminPassBtn');
  if (togglePassBtn) {
    togglePassBtn.addEventListener('click', function () {
      var passInput = document.getElementById('adminPasswordInput');
      if (!passInput) return;
      var show = passInput.type === 'password';
      passInput.type = show ? 'text' : 'password';
      togglePassBtn.textContent = show ? 'Hide' : 'Show';
      togglePassBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  // Auth Handlers
  document.getElementById('adminLoginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = document.getElementById('adminEmailInput').value.trim();
    var password = document.getElementById('adminPasswordInput').value;
    var fb = document.getElementById('adminLoginFeedback');
    fb.innerHTML = '';

    site.apiFetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password })
    })
      .then(function (r) {
        return r.text().then(function (txt) {
          var d = {};
          try { d = txt ? JSON.parse(txt) : {}; } catch (_e) { d = { error: 'Server returned status ' + r.status }; }
          return { ok: r.ok, data: d };
        });
      })
      .then(function (res) {
        if (!res.ok) {
          fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(res.data.error || 'Login failed.') + '</div>';
          return;
        }
        setToken(res.data.token);
        setRefreshToken(res.data.refresh_token || '');
        var setupBox = document.getElementById('adminFirstRunSetupBox');
        if (setupBox) setupBox.style.display = 'none';
        var detDept = (res.data && res.data.admin && formatDeptLabel(res.data.admin.role)) || '';
        loadOverview(true).then(function (ok) {
          if (ok && detDept) showToast('Signed in · Department automatically detected: ' + detDept, false);
        });
      })
      .catch(function (err) {
        fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Network error. Please try again.') + '</div>';
      });
  });

  function openAdminForgotPasswordModal() {
    var modal = document.getElementById('adminForgotPasswordModal');
    if (!modal) return;
    var loginEmail = document.getElementById('adminEmailInput') ? document.getElementById('adminEmailInput').value.trim() : '';
    var targetEmailEl = document.getElementById('admForgotEmailInput');
    if (targetEmailEl && loginEmail) targetEmailEl.value = loginEmail;
    var codeEl = document.getElementById('admResetCodeInput');
    var p1El = document.getElementById('admResetNewPass');
    var p2El = document.getElementById('admResetConfirmPass');
    var fbEl = document.getElementById('admForgotPassFeedback');
    if (codeEl) codeEl.value = '';
    if (p1El) p1El.value = '';
    if (p2El) p2El.value = '';
    if (fbEl) fbEl.innerHTML = '';
    site.openModal(modal);
  }

  var openAdmForgotBtn = document.getElementById('openAdminForgotPassBtn');
  if (openAdmForgotBtn) openAdmForgotBtn.addEventListener('click', openAdminForgotPasswordModal);
  var closeAdmForgotBtn = document.getElementById('closeAdminForgotPassBtn');
  if (closeAdmForgotBtn) closeAdmForgotBtn.addEventListener('click', function () { site.closeModal(document.getElementById('adminForgotPasswordModal')); });
  var cancelAdmForgotBtn = document.getElementById('cancelAdminForgotPassBtn');
  if (cancelAdmForgotBtn) cancelAdmForgotBtn.addEventListener('click', function () { site.closeModal(document.getElementById('adminForgotPasswordModal')); });

  var admReqCodeBtn = document.getElementById('admReqResetCodeBtn');
  if (admReqCodeBtn) {
    admReqCodeBtn.addEventListener('click', function () {
      var emailEl = document.getElementById('admForgotEmailInput');
      var fbEl = document.getElementById('admForgotPassFeedback');
      var email = emailEl ? emailEl.value.trim().toLowerCase() : '';
      if (!email || email.indexOf('@') === -1) {
        if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">Enter your registered staff or admin email first.</div>';
        return;
      }
      admReqCodeBtn.disabled = true;
      if (fbEl) fbEl.innerHTML = '';
      site.apiFetch('/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountType: 'admin', identifier: email })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Unable to request code.') + '</div>';
            return;
          }
          if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Recovery code request processed.') + '</div>';
        })
        .catch(function (err) {
          if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Network error requesting reset code.') + '</div>';
        })
        .finally(function () { admReqCodeBtn.disabled = false; });
    });
  }

  var admForgotForm = document.getElementById('adminForgotPasswordForm');
  if (admForgotForm) {
    admForgotForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = (document.getElementById('admForgotEmailInput') && document.getElementById('admForgotEmailInput').value || '').trim().toLowerCase();
      var code = (document.getElementById('admResetCodeInput') && document.getElementById('admResetCodeInput').value || '').trim();
      var p1 = (document.getElementById('admResetNewPass') && document.getElementById('admResetNewPass').value) || '';
      var p2 = (document.getElementById('admResetConfirmPass') && document.getElementById('admResetConfirmPass').value) || '';
      var fbEl = document.getElementById('admForgotPassFeedback');
      if (fbEl) fbEl.innerHTML = '';
      if (p1.length < 8) {
        if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">New staff/admin password must be at least 8 characters.</div>';
        return;
      }
      if (p1 !== p2) {
        if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">Passwords do not match.</div>';
        return;
      }
      site.apiFetch('/api/auth/confirm-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountType: 'admin', identifier: email, code: code, newPassword: p1 })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok) {
            if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((res.data && res.data.error) || 'Password reset failed.') + '</div>';
            return;
          }
          var loginEmailEl = document.getElementById('adminEmailInput');
          if (loginEmailEl && email) loginEmailEl.value = email;
          site.closeModal(document.getElementById('adminForgotPasswordModal'));
          var loginFb = document.getElementById('adminLoginFeedback');
          if (loginFb) loginFb.innerHTML = '<div class="alert-box alert-success">' + site.escapeHtml((res.data && res.data.message) || 'Password reset successfully. Sign in with your new password.') + '</div>';
        })
        .catch(function (err) {
          if (fbEl) fbEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Network error resetting password.') + '</div>';
        });
    });
  }

  function checkFirstRunSetup() {
    var setupBox = document.getElementById('adminFirstRunSetupBox');
    var emailSelect = document.getElementById('adminSetupEmail');
    if (!setupBox || !emailSelect) return;
    site.apiFetch('/api/admin/setup-status')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.setupRequired || !Array.isArray(data.emails) || !data.emails.length) {
          setupBox.style.display = 'none';
          return;
        }
        emailSelect.innerHTML = data.emails.map(function (em) {
          return '<option value="' + site.escapeHtml(em) + '">' + site.escapeHtml(em) + '</option>';
        }).join('');
        setupBox.style.display = 'block';
      })
      .catch(function () {
        setupBox.style.display = 'none';
      });
  }

  var adminSetupForm = document.getElementById('adminSetupForm');
  if (adminSetupForm) {
    adminSetupForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = (document.getElementById('adminSetupEmail') && document.getElementById('adminSetupEmail').value || '').trim().toLowerCase();
      var pass = (document.getElementById('adminSetupPass') && document.getElementById('adminSetupPass').value) || '';
      var conf = (document.getElementById('adminSetupConfirm') && document.getElementById('adminSetupConfirm').value) || '';
      var fb = document.getElementById('adminSetupFeedback');
      if (fb) fb.innerHTML = '';
      if (pass.length < 8) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Password must be at least 8 characters.</div>';
        return;
      }
      if (pass !== conf) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Passwords do not match.</div>';
        return;
      }
      site.apiFetch('/api/admin/setup-claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: pass })
      })
        .then(function (r) {
          return r.text().then(function (txt) {
            var d = {};
            try { d = txt ? JSON.parse(txt) : {}; } catch (_e) { d = { error: 'Server returned status ' + r.status }; }
            return { ok: r.ok, data: d };
          });
        })
        .then(function (res) {
          if (!res.ok) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(res.data.error || 'Setup claim failed.') + '</div>';
            return;
          }
          setToken(res.data.token);
          setRefreshToken(res.data.refresh_token || '');
          var setupBox = document.getElementById('adminFirstRunSetupBox');
          if (setupBox) setupBox.style.display = 'none';
          adminSetupForm.reset();
          loadOverview(true);
        })
        .catch(function (err) {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Network error. Please try again.') + '</div>';
        });
    });
  }

  function syncCloudButtonVisibility() {
    var connectBtn = document.getElementById('connectCloudBtn');
    if (!connectBtn) return;
    var signedIn = window.ShimogyCloud && typeof window.ShimogyCloud.isAdminSignedIn === 'function' && window.ShimogyCloud.isAdminSignedIn();
    connectBtn.style.display = signedIn ? 'none' : 'inline-flex';
  }

  function exchangeAdminGoogleToken(idToken, fallbackCloudToken) {
    if (window.location.protocol !== 'file:' && idToken) {
      return site.apiFetch('/api/admin/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: idToken })
      })
        .then(function (r) {
          return r.text().then(function (txt) {
            var d = {};
            try { d = txt ? JSON.parse(txt) : {}; } catch (_e) { d = {}; }
            if (!r.ok) {
              throw new Error(d.error || 'Google account could not be verified with live database.');
            }
            return d;
          });
        });
    }
    return Promise.resolve({ token: fallbackCloudToken, refresh_token: '' });
  }

  function handleGoogleAdminSignIn() {
    var fb = document.getElementById('adminLoginFeedback');
    if (fb) fb.innerHTML = '';
    if (!window.ShimogyCloud || typeof window.ShimogyCloud.signInAdminWithGoogle !== 'function') {
      if (fb) fb.innerHTML = '<div class="alert-box alert-error">Google Cloud Sign-In is unavailable offline.</div>';
      else showToast('Google Cloud Sign-In is unavailable offline.', true);
      return;
    }
    var existingToken = getToken();
    var hadLivePgToken = existingToken && existingToken.indexOf('cloud_') !== 0;
    window.ShimogyCloud.signInAdminWithGoogle()
      .then(function (res) {
        return exchangeAdminGoogleToken(res && res.idToken, res && res.token).then(function (liveData) {
          var liveToken = liveData && liveData.token;
          if (liveToken) {
            setToken(liveToken);
            setRefreshToken((liveData && liveData.refresh_token) || '');
          } else if (!hadLivePgToken && res && res.token) {
            setToken(res.token);
            setRefreshToken('');
          }
          syncCloudButtonVisibility();
          loadOverview(true).then(function (ok) {
            if (ok) showToast('Signed in with Google. Department detected from your staff profile.', false);
          });
        });
      })
      .catch(function (err) {
        var msg = (err && err.message) || 'Google Sign-In failed.';
        if (fb && document.getElementById('adminLoginView').style.display !== 'none') {
          fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(msg) + '</div>';
        } else {
          showToast(msg, true);
        }
      });
  }

  var googleAdminBtn = document.getElementById('googleAdminLoginBtn');
  if (googleAdminBtn) googleAdminBtn.addEventListener('click', handleGoogleAdminSignIn);

  var connectCloudBtn = document.getElementById('connectCloudBtn');
  if (connectCloudBtn) connectCloudBtn.addEventListener('click', handleGoogleAdminSignIn);

  document.getElementById('adminLogoutBtn').addEventListener('click', function () {
    disconnectStaffWebSocket();
    staffChatMessagesByChannel = {};
    staffChatUnreadByChannel = {};
    adminClientThreads = [];
    activeClientChatMemberId = null;
    activeClientChatMessages = [];
    apiFetch('/api/logout', { method: 'POST' }).catch(function () {});
    if (window.ShimogyCloud && typeof window.ShimogyCloud.signOutCloud === 'function') {
      window.ShimogyCloud.signOutCloud().catch(function () {});
    }
    setToken('');
    setRefreshToken('');
    document.getElementById('adminWorkspaceView').style.display = 'none';
    document.getElementById('adminLoginView').style.display = 'flex';
  });

  document.getElementById('adminRefreshBtn').addEventListener('click', function () {
    loadOverview();
    showToast('Dashboard data synchronized.', false);
  });

  // Forms Submissions
  document.getElementById('settingsForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var roleNow = normalizeRole(state.staffUser && state.staffUser.role);
    var isAdminNow = isMdAdmin(state.staffUser && state.staffUser.role);
    var payload = {
      stats_members: document.getElementById('setStatsMembers').value,
      stats_capital: document.getElementById('setStatsCapital').value,
      stats_years: document.getElementById('setStatsYears').value,
      stats_hours: document.getElementById('setStatsHours').value,
      about_mission: document.getElementById('setMission').value,
      about_vision: document.getElementById('setVision').value,
      about_story: document.getElementById('setStory').value,
      risk_disclosure: document.getElementById('setRiskDisclosure').value,
      age_consent_policy: document.getElementById('setAgePolicy').value
    };
    if (isAdminNow || roleNow !== 'tech_market') {
      Object.assign(payload, {
        company_name: document.getElementById('setCompanyName').value,
        slogan: document.getElementById('setSlogan').value,
        registration_info: document.getElementById('setRegInfo').value,
        address: document.getElementById('setAddress').value,
        phone_primary: document.getElementById('setPhonePrimary').value,
        phone_secondary: document.getElementById('setPhoneSecondary').value,
        whatsapp_number: document.getElementById('setWhatsapp').value,
        email: document.getElementById('setEmail').value,
        working_hours: document.getElementById('setHours').value,
        logo_url: document.getElementById('setLogoUrl').value,
        social_facebook: document.getElementById('setFacebook').value,
        social_tiktok: document.getElementById('setTiktok').value,
        social_youtube: document.getElementById('setYoutube').value,
        social_instagram: document.getElementById('setInstagram').value,
        withdrawal_charge_pct: document.getElementById('setWithdrawalChargePct') ? document.getElementById('setWithdrawalChargePct').value : '5'
      });
    }
    apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) })
      .then(function () { showToast('Website settings updated across all pages.', false); loadOverview(); })
      .catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('heroSlideForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = document.getElementById('heroEditId').value;
    var payload = {
      badge_text: document.getElementById('heroBadge').value,
      title: document.getElementById('heroTitle').value,
      subtitle: document.getElementById('heroSubtitle').value,
      cta_text: document.getElementById('heroCtaText').value,
      cta_link: document.getElementById('heroCtaLink').value,
      image_url: document.getElementById('heroImageUrl').value,
      image_alt: document.getElementById('heroImageAlt').value,
      sort_order: Number(document.getElementById('heroOrder').value || 1),
      is_active: 1
    };
    apiFetch(id ? '/api/admin/hero-slides/' + id : '/api/admin/hero-slides', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    }).then(function () {
      document.getElementById('heroSlideForm').reset();
      document.getElementById('heroEditId').value = '';
      document.getElementById('cancelHeroEditBtn').style.display = 'none';
      setPreviewImg('heroImgPreview', '', 'assets/shimogy/partnership_65dac3a6.jpg');
      showToast('Hero slide saved.', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('cancelHeroEditBtn').addEventListener('click', function () {
    document.getElementById('heroSlideForm').reset();
    document.getElementById('heroEditId').value = '';
    this.style.display = 'none';
    setPreviewImg('heroImgPreview', '', 'assets/shimogy/partnership_65dac3a6.jpg');
  });

  document.getElementById('testimonialForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = document.getElementById('testEditId').value;
    var payload = {
      client_name: document.getElementById('testClientName').value,
      role: document.getElementById('testRole').value,
      location: document.getElementById('testLocation').value,
      sort_order: Number(document.getElementById('testOrder').value || 1),
      photo_url: document.getElementById('testPhotoUrl').value,
      photo_alt: document.getElementById('testPhotoAlt').value,
      quote: document.getElementById('testQuote').value,
      is_active: 1
    };
    apiFetch(id ? '/api/admin/testimonials/' + id : '/api/admin/testimonials', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    }).then(function () {
      document.getElementById('testimonialForm').reset();
      document.getElementById('testEditId').value = '';
      document.getElementById('cancelTestEditBtn').style.display = 'none';
      setPreviewImg('testPhotoPreview', '', 'assets/shimogy/josephine_a1a0850e.jpg');
      showToast('Investor testimonial saved.', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('cancelTestEditBtn').addEventListener('click', function () {
    document.getElementById('testimonialForm').reset();
    document.getElementById('testEditId').value = '';
    this.style.display = 'none';
    setPreviewImg('testPhotoPreview', '', 'assets/shimogy/josephine_a1a0850e.jpg');
  });

  document.getElementById('publicPlanForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = document.getElementById('planEditId').value;
    var payload = {
      name: document.getElementById('planName').value,
      price: Number(document.getElementById('planPrice').value),
      expected_return: Number(document.getElementById('planReturn').value),
      min_return: (document.getElementById('planMinReturn') && document.getElementById('planMinReturn').value !== '') ? Number(document.getElementById('planMinReturn').value) : null,
      max_return: (document.getElementById('planMaxReturn') && document.getElementById('planMaxReturn').value !== '') ? Number(document.getElementById('planMaxReturn').value) : null,
      duration: document.getElementById('planDuration').value,
      risk: document.getElementById('planRisk').value,
      slots_left: Number(document.getElementById('planSlots').value),
      status: document.getElementById('planStatus').value,
      badge: document.getElementById('planBadge').value,
      image_url: document.getElementById('planImageUrl').value,
      image_alt: document.getElementById('planImageAlt').value,
      description: document.getElementById('planDescription').value
    };
    apiFetch(id ? '/api/admin/plans/' + id : '/api/admin/plans', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    }).then(function () {
      document.getElementById('publicPlanForm').reset();
      document.getElementById('planEditId').value = '';
      document.getElementById('cancelPlanEditBtn').style.display = 'none';
      setPreviewImg('planImgPreview', '', 'assets/shimogy/graph_ddbd7244.jpg');
      showToast('Investment plan saved.', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('cancelPlanEditBtn').addEventListener('click', function () {
    document.getElementById('publicPlanForm').reset();
    document.getElementById('planEditId').value = '';
    this.style.display = 'none';
    setPreviewImg('planImgPreview', '', 'assets/shimogy/graph_ddbd7244.jpg');
  });

  document.getElementById('publicCycleForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = document.getElementById('pubCycleEditId').value;
    var payload = {
      name: document.getElementById('pubCycleName').value,
      contribution: Number(document.getElementById('pubCycleContrib').value),
      payout_duration: document.getElementById('pubCyclePayout').value,
      image_url: document.getElementById('pubCycleImageUrl').value,
      image_alt: document.getElementById('pubCycleImageAlt').value,
      description: document.getElementById('pubCycleDesc').value
    };
    apiFetch(id ? '/api/admin/public-cycles/' + id : '/api/admin/public-cycles', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    }).then(function () {
      document.getElementById('publicCycleForm').reset();
      document.getElementById('pubCycleEditId').value = '';
      document.getElementById('cancelPubCycleEditBtn').style.display = 'none';
      setPreviewImg('pubCycleImgPreview', '', 'assets/shimogy/partnership_65dac3a6.jpg');
      showToast('Public savings cycle saved (Status: Active).', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('cancelPubCycleEditBtn').addEventListener('click', function () {
    document.getElementById('publicCycleForm').reset();
    document.getElementById('pubCycleEditId').value = '';
    this.style.display = 'none';
    setPreviewImg('pubCycleImgPreview', '', 'assets/shimogy/partnership_65dac3a6.jpg');
  });

  var quickTickerForm = document.getElementById('quickTickerForm');
  if (quickTickerForm) {
    quickTickerForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var val = document.getElementById('quickTickerInput').value.trim();
      apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ quick_updates_ticker: val })
      }).then(function () {
        showToast('Quick Updates scrolling banner text updated.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });
  }

  document.getElementById('publicUpdateForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var payload = {
      title: document.getElementById('updTitle').value,
      category: document.getElementById('updCategory').value,
      published_date: document.getElementById('updDate').value,
      image_url: document.getElementById('updImageUrl').value,
      image_alt: document.getElementById('updImageAlt').value,
      excerpt: document.getElementById('updExcerpt').value,
      detail: document.getElementById('updDetail').value
    };
    apiFetch('/api/admin/updates', { method: 'POST', body: JSON.stringify(payload) })
      .then(function () {
        document.getElementById('publicUpdateForm').reset();
        setPreviewImg('updImgPreview', '', 'assets/shimogy/graph_ddbd7244.jpg');
        showToast('Company update published & pushed to subscribed devices.', false);
        loadOverview();
      })
      .catch(function (err) { showToast(err.message, true); });
  });

  var pwaBroadcastForm = document.getElementById('pwaBroadcastForm');
  if (pwaBroadcastForm) {
    pwaBroadcastForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var title = (document.getElementById('bcTitle').value || '').trim();
      var message = (document.getElementById('bcMessage').value || '').trim();
      var url = (document.getElementById('bcTargetUrl').value || './updates.html').trim();
      var imageVal = (document.getElementById('bcImageUrl') && document.getElementById('bcImageUrl').value.trim()) || '';
      if (!title || !message) return;
      apiFetch('/api/admin/pwa/broadcast', {
        method: 'POST',
        body: JSON.stringify({ title: title, body: message, url: url, image: imageVal })
      })
        .then(function (res) {
          pwaBroadcastForm.reset();
          setPreviewImg('bcImagePreview', '', DEFAULT_LOGO_URL);
          var sentCount = res && typeof res.sent === 'number' ? res.sent : 0;
          showToast('Push notification broadcast sent (' + sentCount + ' subscribed devices).', false);
          if (window.ShimogyPWA && typeof window.ShimogyPWA.emitLiveRefreshHint === 'function') {
            window.ShimogyPWA.emitLiveRefreshHint('broadcast');
          }
        })
        .catch(function (err) { showToast(err.message, true); });
    });
  }

  document.getElementById('memberSearchBtn').addEventListener('click', function () {
    renderMembers(document.getElementById('memberSearchInput').value);
  });
  document.getElementById('memberSearchInput').addEventListener('input', function (e) {
    renderMembers(e.target.value);
  });

  document.getElementById('updateMemberForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = document.getElementById('editMemId').value;
    var updatedPhone = document.getElementById('editMemPhone').value;
    var payload = {
      name: document.getElementById('editMemName').value,
      phone: updatedPhone,
      email: document.getElementById('editMemEmail').value,
      group_name: document.getElementById('editMemGroup').value,
      balance: Number(document.getElementById('editMemBalance').value),
      total_invested: Number(document.getElementById('editMemInvested').value),
      status: document.getElementById('editMemStatus').value,
      password: document.getElementById('editMemNewPass').value
    };
    apiFetch('/api/admin/members/' + id, { method: 'PUT', body: JSON.stringify(payload) })
      .then(function () {
        showToast('Client record updated.', false);
        loadOverview();
        inspectMemberByPhone(updatedPhone, true);
      })
      .catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('cmCyclePayout').addEventListener('change', function (e) {
    document.getElementById('cmCycleCustomWrap').style.display = e.target.value === 'Customize' ? 'flex' : 'none';
  });
  document.getElementById('fiCycPayout').addEventListener('change', function (e) {
    document.getElementById('fiCycCustomWrap').style.display = e.target.value === 'Customize' ? 'flex' : 'none';
  });

  document.getElementById('createMemberForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var payoutVal = document.getElementById('cmCyclePayout').value;
    var customVal = document.getElementById('cmCycleCustom').value.trim();
    var invPlan = document.getElementById('cmInvPlan').value.trim();
    var invAmt = Number(document.getElementById('cmInvAmount').value || 0);
    var invReturnsDateEl = document.getElementById('cmInvReturnsDate');
    var savType = document.getElementById('cmSavType').value;
    var loanAmt = Number(document.getElementById('cmLoanAmt').value || 0);
    var loanReturnDateEl = document.getElementById('cmLoanReturnDate');
    var cycName = document.getElementById('cmCycleName').value.trim();
    var cycNumberEl = document.getElementById('cmCycleNumber');
    var cycTypeEl = document.getElementById('cmCycleType');

    var payload = {
      name: document.getElementById('cmName').value.trim(),
      phone: document.getElementById('cmPhone').value.trim(),
      password: document.getElementById('cmPassword').value.trim(),
      email: document.getElementById('cmEmail').value.trim(),
      group_name: document.getElementById('cmGroup').value.trim(),
      balance: Number(document.getElementById('cmBalance').value || 0),
      total_invested: invAmt,
      investment: invPlan && invAmt > 0 ? {
        plan_name: invPlan,
        amount: invAmt,
        expected_return: Number(document.getElementById('cmInvReturn').value || invAmt),
        duration: document.getElementById('cmInvDuration').value.trim() || '60 Days',
        returns_date: invReturnsDateEl ? invReturnsDateEl.value : ''
      } : null,
      savings: savType ? {
        account_type: savType,
        balance: Number(document.getElementById('cmSavBal').value || 0),
        status: site.normalizeSavingsStatus(savType)
      } : null,
      loan: loanAmt > 0 ? {
        amount: loanAmt,
        purpose: document.getElementById('cmLoanPurpose').value.trim() || 'Client Loan',
        duration: document.getElementById('cmLoanDur').value.trim() || '30 days',
        interest_rate: document.getElementById('cmLoanRate').value.trim() || '10%',
        return_date: loanReturnDateEl ? loanReturnDateEl.value : '',
        status: 'active'
      } : null,
      cycle: cycName ? {
        cycle_name: cycName,
        contribution: Number(document.getElementById('cmCycleContrib').value || 0),
        payout_duration: payoutVal === 'Customize' && customVal ? customVal : payoutVal,
        number_of_members: Number(document.getElementById('cmCycleMembers').value || 10),
        cycle_number: Number(cycNumberEl ? cycNumberEl.value || 1 : 1),
        cycle_type: cycTypeEl ? cycTypeEl.value : 'public'
      } : null
    };

    apiFetch('/api/admin/members', { method: 'POST', body: JSON.stringify(payload) })
      .then(function () {
        document.getElementById('createMemberForm').reset();
        document.getElementById('cmCycleCustomWrap').style.display = 'none';
        showToast('Client created with all linked investments, savings, loans, and cycles.', false);
        loadOverview();
      })
      .catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('addInvForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var retDateEl = document.getElementById('fiInvReturnsDate');
    apiFetch('/api/admin/investments', {
      method: 'POST',
      body: JSON.stringify({
        member_phone: document.getElementById('fiInvPhone').value.trim(),
        member_name: document.getElementById('fiInvName').value.trim(),
        plan_name: document.getElementById('fiInvPlan').value.trim(),
        amount: Number(document.getElementById('fiInvAmt').value),
        expected_return: Number(document.getElementById('fiInvRet').value),
        duration: document.getElementById('fiInvDur').value.trim(),
        returns_date: retDateEl ? retDateEl.value : ''
      })
    }).then(function () {
      document.getElementById('addInvForm').reset();
      showToast('Investment recorded and synced to client portal.', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('addSavForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var acctType = document.getElementById('fiSavType').value;
    apiFetch('/api/admin/savings', {
      method: 'POST',
      body: JSON.stringify({
        member_phone: document.getElementById('fiSavPhone').value.trim(),
        member_name: document.getElementById('fiSavName').value.trim(),
        account_type: acctType,
        balance: Number(document.getElementById('fiSavBal').value),
        status: site.normalizeSavingsStatus(acctType)
      })
    }).then(function () {
      document.getElementById('addSavForm').reset();
      showToast('Savings account recorded (Status: ' + site.normalizeSavingsStatus(acctType) + ').', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('addLoanForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var loanRetEl = document.getElementById('fiLoanReturnDate');
    apiFetch('/api/admin/loans', {
      method: 'POST',
      body: JSON.stringify({
        member_phone: document.getElementById('fiLoanPhone').value.trim(),
        member_name: document.getElementById('fiLoanName').value.trim(),
        amount: Number(document.getElementById('fiLoanAmt').value),
        duration: document.getElementById('fiLoanDur').value.trim(),
        purpose: document.getElementById('fiLoanPurpose').value.trim(),
        interest_rate: document.getElementById('fiLoanRate').value.trim(),
        return_date: loanRetEl ? loanRetEl.value : '',
        status: document.getElementById('fiLoanStatus').value
      })
    }).then(function () {
      document.getElementById('addLoanForm').reset();
      showToast('Client loan recorded with Returning Date & Daily Countdown.', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  document.getElementById('addCycleForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var pVal = document.getElementById('fiCycPayout').value;
    var cVal = document.getElementById('fiCycCustom').value.trim();
    var cycNumEl = document.getElementById('fiCycNumber');
    var cycTypeEl = document.getElementById('fiCycType');
    apiFetch('/api/admin/member-cycles', {
      method: 'POST',
      body: JSON.stringify({
        member_phone: document.getElementById('fiCycPhone').value.trim(),
        member_name: document.getElementById('fiCycName').value.trim(),
        cycle_name: document.getElementById('fiCycTitle').value.trim(),
        contribution: Number(document.getElementById('fiCycContrib').value),
        number_of_members: Number(document.getElementById('fiCycMembers').value),
        cycle_number: Number(cycNumEl ? cycNumEl.value || 1 : 1),
        cycle_type: cycTypeEl ? cycTypeEl.value : 'public',
        payout_duration: pVal === 'Customize' && cVal ? cVal : pVal
      })
    }).then(function () {
      document.getElementById('addCycleForm').reset();
      document.getElementById('fiCycCustomWrap').style.display = 'none';
      showToast('Client cycle recorded with Cycle Number.', false);
      loadOverview();
    }).catch(function (err) { showToast(err.message, true); });
  });

  var secEmailInput = document.getElementById('secAdminEmail');
  if (secEmailInput) {
    secEmailInput.addEventListener('input', function () {
      secEmailInput.dataset.userEdited = '1';
    });
  }

  var secPassToggleBtn = document.getElementById('secAdminPassToggle');
  if (secPassToggleBtn) {
    secPassToggleBtn.addEventListener('click', function () {
      var pEl = document.getElementById('secAdminPass');
      if (!pEl) return;
      var show = pEl.type === 'password';
      pEl.type = show ? 'text' : 'password';
      secPassToggleBtn.textContent = show ? 'Hide' : 'Show';
      secPassToggleBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  document.getElementById('adminSecurityForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var newEmailVal = (document.getElementById('secAdminEmail').value || '').trim().toLowerCase();
    var newPassVal = document.getElementById('secAdminPass').value || '';
    if (newPassVal && newPassVal.length < 6) {
      showToast('Password must be at least 6 characters.', true);
      return;
    }
    if (!newPassVal && newEmailVal === String(state.currentAdminEmail || '').trim().toLowerCase()) {
      showToast('Enter a new email address or a new password (min 6 characters) to update.', true);
      return;
    }
    apiFetch('/api/admin/change-password', {
      method: 'POST',
      body: JSON.stringify({
        newEmail: newEmailVal,
        newPassword: newPassVal
      })
    }).then(function (res) {
      document.getElementById('secAdminPass').value = '';
      if (res && res.email) {
        state.currentAdminEmail = res.email;
        document.getElementById('secAdminEmail').value = res.email;
        delete document.getElementById('secAdminEmail').dataset.userEdited;
        var secNoteEl = document.getElementById('secCurrentAdminNote');
        if (secNoteEl) secNoteEl.textContent = 'Currently signed in as: ' + res.email;
      }
      var toastMsg = 'Administrator credentials updated.';
      if (res && res.note) {
        toastMsg += ' ' + res.note;
      }
      showToast(toastMsg, false);
    }).catch(function (err) { showToast(err.message, true); });
  });

  function openStaffEditModal(userObj) {
    var modal = document.getElementById('staffUserEditModal');
    if (!modal || !userObj) return;
    document.getElementById('editSuId').value = String(userObj.id || '');
    document.getElementById('editSuName').value = userObj.name || '';
    document.getElementById('editSuEmail').value = userObj.email || '';
    document.getElementById('editSuRole').value = String(userObj.role || 'admin').toLowerCase();
    document.getElementById('editSuStatus').value = Number(userObj.is_active === 0 ? 0 : 1) === 0 ? '0' : '1';
    document.getElementById('editSuPhone').value = userObj.phone || '';
    document.getElementById('editSuLimit').value = String(Number(userObj.approval_limit || 0));
    var teamEl = document.getElementById('editSuServiceTeam');
    if (teamEl) teamEl.value = String(userObj.service_team || '');
    document.getElementById('editSuPassword').value = '';
    document.getElementById('editSuReason').value = '';
    var fb = document.getElementById('staffUserEditFeedback');
    if (fb) fb.innerHTML = '';
    site.openModal(modal);
  }

  function openTargetResetModal(type, targetObj) {
    var modal = document.getElementById('adminTargetResetModal');
    if (!modal || !targetObj) return;
    var isAdminTarget = type === 'admin';
    document.getElementById('trResetType').value = isAdminTarget ? 'admin' : 'member';
    document.getElementById('trResetId').value = String(targetObj.id || '');
    document.getElementById('adminTargetResetTitle').textContent = isAdminTarget ? 'Reset Staff / Admin Password' : 'Reset Client Portal Password';
    document.getElementById('trResetPassRule').textContent = isAdminTarget ? '(min 8 characters)' : '(min 4 characters)';
    var passIn = document.getElementById('trResetNewPass');
    var confIn = document.getElementById('trResetConfirmPass');
    if (passIn) { passIn.value = ''; passIn.minLength = isAdminTarget ? 8 : 4; }
    if (confIn) { confIn.value = ''; confIn.minLength = isAdminTarget ? 8 : 4; }
    document.getElementById('trResetNote').value = '';
    var sumEl = document.getElementById('trResetTargetSummary');
    if (sumEl) {
      sumEl.innerHTML =
        '<strong>' + site.escapeHtml(targetObj.name || (isAdminTarget ? 'Staff / Admin' : 'Client')) + '</strong> · ' +
        '<span class="font-mono-num">' + site.escapeHtml((isAdminTarget ? targetObj.email : (targetObj.phone || targetObj.email)) || '--') + '</span>' +
        (targetObj.role ? ' · Role: <strong>' + site.escapeHtml(targetObj.role) + '</strong>' : '');
    }
    var fb = document.getElementById('trResetFeedback');
    if (fb) fb.innerHTML = '';
    var codeBox = document.getElementById('trGeneratedCodeBox');
    if (codeBox) { codeBox.style.display = 'none'; codeBox.innerHTML = ''; }
    site.openModal(modal);
  }

  var closeEditSuBtn = document.getElementById('closeStaffUserEditModalBtn');
  if (closeEditSuBtn) closeEditSuBtn.addEventListener('click', function () { site.closeModal(document.getElementById('staffUserEditModal')); });
  var cancelEditSuBtn = document.getElementById('cancelStaffUserEditBtn');
  if (cancelEditSuBtn) cancelEditSuBtn.addEventListener('click', function () { site.closeModal(document.getElementById('staffUserEditModal')); });

  var staffUserEditForm = document.getElementById('staffUserEditForm');
  if (staffUserEditForm) {
    staffUserEditForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var uid = document.getElementById('editSuId').value;
      var pw = document.getElementById('editSuPassword').value;
      var fb = document.getElementById('staffUserEditFeedback');
      if (fb) fb.innerHTML = '';
      if (pw && pw.length < 8) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">New password must be at least 8 characters.</div>';
        return;
      }
      var teamEl = document.getElementById('editSuServiceTeam');
      var payload = {
        name: document.getElementById('editSuName').value.trim(),
        email: document.getElementById('editSuEmail').value.trim().toLowerCase(),
        role: document.getElementById('editSuRole').value,
        is_active: document.getElementById('editSuStatus').value === '1' ? 1 : 0,
        phone: document.getElementById('editSuPhone').value.trim(),
        approval_limit: Number(document.getElementById('editSuLimit').value || 0),
        service_team: teamEl ? teamEl.value : '',
        reason: document.getElementById('editSuReason').value.trim()
      };
      if (pw) payload.password = pw;
      apiFetch('/api/admin/admins/' + encodeURIComponent(uid), {
        method: 'PUT',
        body: JSON.stringify(payload)
      })
        .then(function () {
          site.closeModal(document.getElementById('staffUserEditModal'));
          showToast('Admin / staff account updated.', false);
          loadAuthorizedAdmins();
          loadOverview();
        })
        .catch(function (err) {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(err.message || 'Update failed.') + '</div>';
        });
    });
  }

  var closeTargetResetBtn = document.getElementById('closeTargetResetModalBtn');
  if (closeTargetResetBtn) closeTargetResetBtn.addEventListener('click', function () { site.closeModal(document.getElementById('adminTargetResetModal')); });

  var targetResetForm = document.getElementById('adminTargetResetForm');
  if (targetResetForm) {
    targetResetForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var type = document.getElementById('trResetType').value;
      var id = document.getElementById('trResetId').value;
      var p1 = document.getElementById('trResetNewPass').value;
      var p2 = document.getElementById('trResetConfirmPass').value;
      var note = document.getElementById('trResetNote').value.trim();
      var minLen = type === 'admin' ? 8 : 4;
      var fb = document.getElementById('trResetFeedback');
      if (fb) fb.innerHTML = '';
      if (!p1 || p1.length < minLen) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Password must be at least ' + minLen + ' characters.</div>';
        return;
      }
      if (p1 !== p2) {
        if (fb) fb.innerHTML = '<div class="alert-box alert-error">Confirmation password does not match.</div>';
        return;
      }
      var endpoint = type === 'admin'
        ? '/api/admin/admins/' + encodeURIComponent(id) + '/reset-password'
        : '/api/admin/members/' + encodeURIComponent(id) + '/reset-password';
      apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ newPassword: p1, note: note })
      })
        .then(function (res) {
          site.closeModal(document.getElementById('adminTargetResetModal'));
          showToast((res && res.message) || 'Password reset successfully.', false);
          loadOverview();
        })
        .catch(function (err) {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(err.message || 'Reset failed.') + '</div>';
        });
    });
  }

  var issueResetCodeBtn = document.getElementById('trIssueResetCodeBtn');
  if (issueResetCodeBtn) {
    issueResetCodeBtn.addEventListener('click', function () {
      var type = document.getElementById('trResetType').value;
      var id = document.getElementById('trResetId').value;
      var fb = document.getElementById('trResetFeedback');
      var codeBox = document.getElementById('trGeneratedCodeBox');
      if (fb) fb.innerHTML = '';
      if (codeBox) { codeBox.style.display = 'none'; codeBox.innerHTML = ''; }
      var endpoint = type === 'admin'
        ? '/api/admin/admins/' + encodeURIComponent(id) + '/issue-reset-code'
        : '/api/admin/members/' + encodeURIComponent(id) + '/issue-reset-code';
      issueResetCodeBtn.disabled = true;
      apiFetch(endpoint, { method: 'POST', body: JSON.stringify({}) })
        .then(function (res) {
          if (codeBox) {
            codeBox.style.display = 'block';
            codeBox.innerHTML =
              (res && res.resetCode
                ? '<div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:4px;">One-Time 6-Digit Recovery Code (valid 15 minutes):</div>' +
                  '<div class="font-mono-num" style="font-size:1.5rem;font-weight:800;letter-spacing:0.18em;color:var(--navy-900);margin-bottom:6px;">' + site.escapeHtml(res.resetCode) + '</div>'
                : '') +
              '<div style="font-size:0.84rem;">' + site.escapeHtml((res && res.message) || 'Recovery code generated.') + '</div>';
          }
        })
        .catch(function (err) {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(err.message || 'Could not generate recovery code.') + '</div>';
        })
        .finally(function () { issueResetCodeBtn.disabled = false; });
    });
  }

  function loadAuthorizedAdmins() {
    var tbody = document.getElementById('authorizedAdminsBody');
    if (!tbody) return Promise.resolve();
    return apiFetch('/api/admin/admins')
      .then(function (res) {
        var rows = (res && res.admins) || [];
        tbody.innerHTML = rows.map(function (a) {
          var isSelf = String(a.email || '').toLowerCase() === String(state.currentAdminEmail || '').toLowerCase();
          var isActive = Number(a.is_active === 0 ? 0 : 1) === 1;
          var roleVal = String(a.role || 'admin').toLowerCase();
          return (
            '<tr>' +
              '<td><strong>' + site.escapeHtml(a.email || '') + '</strong>' + (isSelf ? ' <span class="status-badge status-active">Current</span>' : '') + '</td>' +
              '<td>' + site.escapeHtml(a.name || 'SHIMOGY Administrator') + '</td>' +
              '<td><span class="role-tag role-' + site.escapeHtml(roleVal) + '">' + site.escapeHtml(roleVal) + '</span></td>' +
              '<td>' + statusTagHtml(isActive ? 'ACTIVE' : 'DISABLED') + '</td>' +
              '<td>' + site.escapeHtml(String(a.created_at || '').slice(0, 10) || '--') + '</td>' +
              '<td><div class="table-actions">' +
                '<button type="button" class="btn btn-outline btn-sm edit-auth-admin-btn" data-id="' + site.escapeHtml(a.id) + '">Edit</button>' +
                '<button type="button" class="btn btn-outline btn-sm reset-auth-admin-btn" data-id="' + site.escapeHtml(a.id) + '">Reset Pass</button>' +
                (isSelf ? '<span style="font-size:0.78rem;color:var(--text-muted);padding:0 6px;">Signed In</span>' : '<button type="button" class="btn btn-danger btn-sm del-auth-admin-btn" data-id="' + site.escapeHtml(a.id) + '">Remove</button>') +
              '</div></td>' +
            '</tr>'
          );
        }).join('') || '<tr><td colspan="6">No authorized administrator accounts found.</td></tr>';

        var byId = {};
        rows.forEach(function (r) { byId[String(r.id)] = r; });

        tbody.querySelectorAll('.edit-auth-admin-btn').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var target = byId[String(btn.getAttribute('data-id'))];
            if (target) openStaffEditModal(target);
          });
        });

        tbody.querySelectorAll('.reset-auth-admin-btn').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var target = byId[String(btn.getAttribute('data-id'))];
            if (target) openTargetResetModal('admin', target);
          });
        });

        tbody.querySelectorAll('.del-auth-admin-btn').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
            var delId = String(btn.getAttribute('data-id') || '');
            btn.disabled = true;
            btn.textContent = 'Removing...';
            apiFetch('/api/admin/admins/' + encodeURIComponent(delId), { method: 'DELETE' })
              .then(function () {
                state.staffUsers = (state.staffUsers || []).filter(function (u) { return String(u.id) !== delId; });
                if (typeof renderGovernance === 'function') renderGovernance();
                showToast('Administrator / staff account permanently deleted.', false);
                loadAuthorizedAdmins();
                loadOverview();
              })
              .catch(function (err) {
                btn.disabled = false;
                delete btn.dataset.confirmed;
                btn.textContent = 'Remove';
                showToast(err.message, true);
              });
          });
        });
      })
      .catch(function () {});
  }

  var authAdminsForm = document.getElementById('adminAuthorizedEmailsForm');
  if (authAdminsForm) {
    authAdminsForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var emailEl = document.getElementById('authAdminEmailInput');
      var nameEl = document.getElementById('authAdminNameInput');
      var roleEl = document.getElementById('authAdminRoleSelect');
      var passEl = document.getElementById('authAdminPasswordInput');
      var emailVal = emailEl ? emailEl.value.trim().toLowerCase() : '';
      var nameVal = nameEl ? nameEl.value.trim() : '';
      var roleVal = roleEl ? roleEl.value : 'admin';
      var passVal = passEl ? passEl.value : '';
      if (!emailVal) return;
      if (!passVal || passVal.length < 8) {
        showToast('Initial password (at least 8 characters) is required so the account is saved in Auth.', true);
        return;
      }
      var payload = { email: emailVal, name: nameVal || 'SHIMOGY Administrator', role: roleVal, password: passVal };
      apiFetch('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
        .then(function () {
          authAdminsForm.reset();
          showToast('Added ' + emailVal + ' (' + roleVal + ') and saved credentials immediately.', false);
          loadAuthorizedAdmins();
          loadOverview();
        })
        .catch(function (err) { showToast(err.message, true); });
    });
  }

  var verifyLiveSyncBtn = document.getElementById('verifyLiveSyncBtn');
  if (verifyLiveSyncBtn) {
    verifyLiveSyncBtn.addEventListener('click', function () {
      renderDbConnectionBadge();
      loadOverview();
      showToast('Live cloud database & server status refreshed.', false);
    });
  }

  // Bind image upload inputs and live preview thumbnails
  bindImagePreview('setLogoUrl', 'setLogoPreview', DEFAULT_LOGO_URL);
  bindImageUpload('setLogoUpload', 'setLogoUrl', 'setLogoPreview', DEFAULT_LOGO_URL);
  bindImagePreview('bcImageUrl', 'bcImagePreview', DEFAULT_LOGO_URL);
  bindImageUpload('bcImageUpload', 'bcImageUrl', 'bcImagePreview', DEFAULT_LOGO_URL);
  bindImagePreview('heroImageUrl', 'heroImgPreview', 'assets/shimogy/partnership_65dac3a6.jpg');
  bindImageUpload('heroImageUpload', 'heroImageUrl', 'heroImgPreview', 'assets/shimogy/partnership_65dac3a6.jpg');
  bindImagePreview('testPhotoUrl', 'testPhotoPreview', 'assets/shimogy/josephine_a1a0850e.jpg');
  bindImageUpload('testPhotoUpload', 'testPhotoUrl', 'testPhotoPreview', 'assets/shimogy/josephine_a1a0850e.jpg');
  bindImagePreview('planImageUrl', 'planImgPreview', 'assets/shimogy/graph_ddbd7244.jpg');
  bindImageUpload('planImageUpload', 'planImageUrl', 'planImgPreview', 'assets/shimogy/graph_ddbd7244.jpg');
  bindImagePreview('pubCycleImageUrl', 'pubCycleImgPreview', 'assets/shimogy/partnership_65dac3a6.jpg');
  bindImageUpload('pubCycleImageUpload', 'pubCycleImageUrl', 'pubCycleImgPreview', 'assets/shimogy/partnership_65dac3a6.jpg');
  bindImagePreview('updImageUrl', 'updImgPreview', 'assets/shimogy/graph_ddbd7244.jpg');
  bindImageUpload('updImageUpload', 'updImageUrl', 'updImgPreview', 'assets/shimogy/graph_ddbd7244.jpg');

  window.addEventListener('shimogy:theme-change', function () {
    var workspace = document.getElementById('adminWorkspaceView');
    if (workspace && workspace.style.display !== 'none') {
      renderStaffOverviewCharts();
      renderOverviewCharts();
    }
  });

  window.addEventListener('shimogy:cloud-auth', function (e) {
    var detail = (e && e.detail) || {};
    syncCloudButtonVisibility();
    var curToken = getToken();
    if (detail.isAdmin && detail.user && (!curToken || curToken.indexOf('cloud_') === 0)) {
      var cloudToken = 'cloud_adm_' + detail.user.uid;
      if (window.location.protocol !== 'file:' && window.ShimogyCloud && typeof window.ShimogyCloud.getIdToken === 'function') {
        window.ShimogyCloud.getIdToken()
          .then(function (idToken) { return exchangeAdminGoogleToken(idToken, cloudToken); })
          .then(function (liveToken) {
            if (liveToken) {
              setToken(liveToken);
              loadOverview(false);
            }
          })
          .catch(function () {});
      } else if (window.location.protocol === 'file:') {
        setToken(cloudToken);
        loadOverview(false);
      }
    }
  });

  // --- V2.0 SMART RECEIPT, MAKER-CHECKER & MULTI-ROLE OPERATIONS MODULE ---
  var activeReceiptPayload = null;

  function statusTagHtml(status) {
    var s = String(status || '').toUpperCase();
    var cls = 'status-pending';
    var label = s || '--';
    if (s === 'EXECUTED_POSTED' || s === 'ISSUED') { cls = 'status-active'; label = 'Success'; }
    else if (s === 'ACTIVE' || s === 'COMPLETED' || s === 'SENT' || s === 'SUCCESS') cls = 'status-active';
    else if (s === 'REJECTED' || s === 'EXECUTION_FAILED' || s === 'FAILED' || s === 'BLOCKED_OPT_OUT' || s === 'REVERSED') cls = 'status-danger';
    return '<span class="role-tag ' + cls + '">' + site.escapeHtml(label) + '</span>';
  }

  function renderV2Overview() {
    var u = state.staffUser || {};
    var k = state.kpis || {};
    var role = normalizeRole(u.role || 'operations');
    var adminOverride = isMdAdmin(u.role);
    var titleEl = document.getElementById('staffWelcomeTitle');
    var metaEl = document.getElementById('staffWelcomeMeta');
    if (titleEl) titleEl.textContent = 'Welcome, ' + (u.name || 'Staff Officer');
    if (metaEl) {
      var limitText = Number(u.approval_limit || 0) > 0 ? site.formatUGX(u.approval_limit) : 'Unlimited';
      metaEl.textContent = 'Department: ' + formatDeptLabel(role) + ' · Staff Code: ' + (u.staff_code || '--') + ' · Approval Limit: ' + limitText;
    }

    var map = {
      v2KpiTxSubmitted: k.tx_submitted || 0,
      v2KpiTxApproved: k.tx_approved_pending || 0,
      v2KpiTxPosted: k.tx_posted || 0,
      v2KpiAppsPending: k.accounts_pending || 0,
      v2KpiEnquiriesNew: k.enquiries_new || 0,
      tmKpiPlans: k.plansCount !== undefined ? k.plansCount : (state.plans || []).length,
      tmKpiCycles: k.cyclesCount !== undefined ? k.cyclesCount : (state.publicCycles || []).length,
      tmKpiUpdates: k.updatesCount !== undefined ? k.updatesCount : (state.updates || []).length,
      tmKpiSlides: k.slidesCount !== undefined ? k.slidesCount : (state.heroSlides || []).length,
      tmKpiTestimonials: k.testimonialsCount !== undefined ? k.testimonialsCount : (state.testimonials || []).length
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = String(map[id]);
    });

    var quickWrap = document.getElementById('staffQuickNavActions');
    if (quickWrap) {
      var btns = [];
      if (role === 'operations' || adminOverride) {
        btns.push('<button type="button" class="btn btn-primary btn-sm v2-jump-btn" data-tab="tab-ops-desk">Operations Teams &amp; Support</button>');
        btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-tx-initiate">Initiate Transaction</button>');
        btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-open-account">Open Account</button>');
        btns.push('<button type="button" class="btn btn-primary btn-sm v2-jump-btn" data-tab="tab-client-chat">Client Live Chat</button>');
      }
      if (role === 'manager' || adminOverride) {
        btns.push('<button type="button" class="btn btn-accent btn-sm v2-jump-btn" data-tab="tab-manager-queue">Manager Queue (' + (k.tx_submitted || 0) + ')</button>');
        btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-open-account">Open Account</button>');
      }
      if (role === 'finance' || adminOverride) {
        btns.push('<button type="button" class="btn btn-primary btn-sm v2-jump-btn" data-tab="tab-finance-queue">Finance Execution (' + (k.tx_approved_pending || 0) + ')</button>');
        btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-internal-accounts">Accounts (Internal)</button>');
      }
      if (role === 'tech_market' || adminOverride) {
        btns.push('<button type="button" class="btn btn-accent btn-sm v2-jump-btn" data-tab="tab-updates">Push Broadcast &amp; News</button>');
        btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-plans">Investment Plans</button>');
      }
      btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-staff-chat">Staff Chat</button>');
      btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-board-room">Board Room</button>');
      if (role === 'finance' || adminOverride) {
        btns.push('<button type="button" class="btn btn-outline btn-sm v2-jump-btn" data-tab="tab-ledger-receipts">Receipts &amp; Ledger</button>');
      }
      quickWrap.innerHTML = btns.join('');
      quickWrap.querySelectorAll('.v2-jump-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          switchTab(b.getAttribute('data-tab'), b.textContent.replace(/\s*\(\d+\)$/, ''));
        });
      });
    }

    var recGrid = document.getElementById('channelReconcileGrid');
    if (recGrid) {
      var cr = state.channelReconciliation || {};
      var channels = [
        { key: 'CASH', title: 'Cash Desk (Kampala)' },
        { key: 'MOMO', title: 'Mobile Money (MTN / Airtel)' },
        { key: 'BANK', title: 'Bank Transfers' }
      ];
      recGrid.innerHTML = channels.map(function (c) {
        var row = cr[c.key] || {};
        return (
          '<div class="channel-reconcile-card">' +
            '<h4>' + site.escapeHtml(c.title) + '</h4>' +
            '<div class="channel-reconcile-metrics">' +
              '<div><span>Approved Pending (' + Number(row.pending_count || 0) + ')</span><strong>' + site.formatUGX(row.pending_amount || 0) + '</strong></div>' +
              '<div><span>Executed Posted (' + Number(row.posted_count || 0) + ')</span><strong>' + site.formatUGX(row.posted_amount || 0) + '</strong></div>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    renderStaffOverviewCharts();
  }

  function syncTxChannelFields() {
    var chanEl = document.getElementById('txChannelSelect');
    var chan = String((chanEl && chanEl.value) || 'CASH').toUpperCase();
    var momoWrap = document.getElementById('txPaymentPhoneWrap');
    var momoInput = document.getElementById('txPaymentPhoneInput');
    var bankWrap = document.getElementById('txBankAccWrap');
    var bankInput = document.getElementById('txBankAccInput');
    if (momoWrap) momoWrap.style.display = chan === 'MOMO' ? 'block' : 'none';
    if (momoInput) momoInput.required = chan === 'MOMO';
    if (bankWrap) bankWrap.style.display = chan === 'BANK' ? 'grid' : 'none';
    if (bankInput) bankInput.required = chan === 'BANK';
  }

  function updateTxSummaryCard() {
    var memSel = document.getElementById('txMemberSelect');
    var accSel = document.getElementById('txAccountSelect');
    var srvSel = document.getElementById('txServiceSelect');
    var teamSel = document.getElementById('txServiceTeamSelect');
    var typeSel = document.getElementById('txTypeSelect');
    var chanSel = document.getElementById('txChannelSelect');
    var momoEl = document.getElementById('txPaymentPhoneInput');
    var bankEl = document.getElementById('txBankAccInput');
    var amtEl = document.getElementById('txAmountInput');
    var benEl = document.getElementById('txBeneficiaryInput');
    var simpleLimit = Number((state.opsLimits && state.opsLimits.finance_simple_tx_limit) || 1000000);
    var amtNum = Math.round(Number((amtEl && amtEl.value) || 0));
    var chanVal = chanSel ? chanSel.value : '';
    var srcSuffix = '';
    if (chanVal === 'MOMO' && momoEl && momoEl.value.trim()) srcSuffix = ' (' + momoEl.value.trim() + ')';
    else if (chanVal === 'BANK' && bankEl && bankEl.value.trim()) srcSuffix = ' (' + bankEl.value.trim() + ')';

    if (document.getElementById('txSumMember')) {
      document.getElementById('txSumMember').textContent = (memSel && memSel.selectedOptions[0]) ? memSel.selectedOptions[0].textContent : '--';
    }
    if (document.getElementById('txSumAccount')) {
      document.getElementById('txSumAccount').textContent = (accSel && accSel.value) ? accSel.selectedOptions[0].textContent : 'General Profile';
    }
    if (document.getElementById('txSumService')) {
      var srvTxt = (srvSel && srvSel.selectedOptions[0]) ? srvSel.selectedOptions[0].textContent : '--';
      var teamTxt = teamSel && teamSel.value ? (' · ' + formatTeamLabel(teamSel.value)) : '';
      document.getElementById('txSumService').textContent = srvTxt + teamTxt;
    }
    if (document.getElementById('txSumChannel')) {
      document.getElementById('txSumChannel').textContent = (typeSel ? typeSel.value : '') + ' · ' + chanVal + srcSuffix;
    }
    if (document.getElementById('txSumAmount')) {
      document.getElementById('txSumAmount').textContent = site.formatUGX(amtNum);
    }
    if (document.getElementById('txSumBeneficiary')) {
      document.getElementById('txSumBeneficiary').textContent = (benEl && benEl.value.trim()) || '--';
    }
    var limitTag = document.getElementById('txSimpleLimitTag');
    if (limitTag) limitTag.textContent = site.formatUGX(simpleLimit);
    var tierEl = document.getElementById('txSumRoutingTier');
    if (tierEl) {
      if (amtNum <= 0) tierEl.textContent = '--';
      else if (amtNum <= simpleLimit) tierEl.textContent = 'Simple → Finance Direct (Manager Overseen)';
      else tierEl.textContent = 'Above Limit → Requires Manager Approval';
    }
  }

  function populateTxAccountDropdown(memberId, presetAccountId) {
    var accSel = document.getElementById('txAccountSelect');
    if (!accSel) return;
    var accs = (state.accounts || []).filter(function (a) {
      return !memberId || String(a.member_id) === String(memberId);
    });
    accSel.innerHTML = '<option value="">-- General Member Profile --</option>' + accs.map(function (a) {
      var balSuffix = (a.balance !== undefined && a.balance !== null) ? (' · ' + site.formatUGX(a.balance || 0)) : '';
      return '<option value="' + site.escapeHtml(a.id) + '" data-num="' + site.escapeHtml(a.account_number) + '">' +
        site.escapeHtml(a.account_number + ' (' + a.product_type + balSuffix + ')') + '</option>';
    }).join('');
    if (presetAccountId) {
      accSel.value = String(presetAccountId);
    } else if (memberId && accs.length === 1) {
      accSel.value = String(accs[0].id);
    }
    updateTxSummaryCard();
  }

  function renderTxInitiate() {
    var memSel = document.getElementById('txMemberSelect');
    var srvSel = document.getElementById('txServiceSelect');
    if (memSel) {
      var prevMem = memSel.value;
      memSel.innerHTML = (state.members || []).map(function (m) {
        return '<option value="' + site.escapeHtml(m.id) + '">' + site.escapeHtml(m.name + ' (' + m.phone + ')') + '</option>';
      }).join('') || '<option value="">No registered clients yet</option>';
      if (prevMem && state.members.some(function (m) { return String(m.id) === String(prevMem); })) {
        memSel.value = prevMem;
      }
      populateTxAccountDropdown(memSel.value);
    }
    if (srvSel) {
      var prevSrv = srvSel.value;
      srvSel.innerHTML = (state.servicesCatalogue || []).filter(function (s) { return s.is_active !== false; }).map(function (s) {
        return '<option value="' + site.escapeHtml(s.code) + '">' + site.escapeHtml(s.name + ' [' + s.reporting_category + ']') + '</option>';
      }).join('');
      if (prevSrv) srvSel.value = prevSrv;
    }
    updateTxSummaryCard();

    var tbody = document.getElementById('txMyRequestsBody');
    if (!tbody) return;
    var q = ((document.getElementById('txReqSearchInput') || {}).value || '').trim().toLowerCase();
    var stFilter = ((document.getElementById('txReqStatusFilter') || {}).value || 'all').toUpperCase();
    var rows = (state.transactionRequests || []).filter(function (r) {
      var rst = String(r.status || '').toUpperCase();
      var stOk = stFilter === 'ALL' || rst === stFilter ||
        (stFilter === 'SUBMITTED' && rst === 'PENDING') ||
        (stFilter === 'APPROVED_PENDING_EXECUTION' && rst === 'APPROVED_AWAITING_FINANCE');
      var qOk = !q ||
        String(r.request_code || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.member_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.service_code || '').toLowerCase().indexOf(q) !== -1;
      return stOk && qOk;
    });
    var txMetaEl = document.getElementById('txReqCountMeta');
    if (txMetaEl) txMetaEl.textContent = rows.length + ' requests';
    tbody.innerHTML = rows.map(function (r) {
      var canEdit = (r.status === 'DRAFT' || r.status === 'RETURNED_FOR_CORRECTION');
      var actionBtns = [];
      if (canEdit) {
        actionBtns.push('<button type="button" class="btn btn-outline btn-sm tx-edit-btn" data-id="' + site.escapeHtml(r.id) + '">Edit / Resubmit</button>');
      }
      if (r.receipt_number) {
        actionBtns.push('<button type="button" class="btn btn-primary btn-sm v2-open-receipt-btn" data-receipt="' + site.escapeHtml(r.receipt_number) + '">Receipt ' + site.escapeHtml(r.receipt_number) + '</button>');
      }
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(r.request_code || ('REQ-' + r.id)) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.member_name || '') + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.account_number || r.member_phone || '') + '</div></td>' +
          '<td>' + site.escapeHtml(r.service_code) + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.transaction_type) + '</div></td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.proposed_channel) + '</td>' +
          '<td>' + statusTagHtml(r.status) + '</td>' +
          '<td>' + (r.return_reason ? '<div style="font-size:0.78rem;color:var(--warning-text);margin-bottom:4px;">' + site.escapeHtml(r.return_reason) + '</div>' : '') + '<div class="table-actions">' + (actionBtns.join('') || '--') + '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="7">No transaction requests match the filter.</td></tr>';

    tbody.querySelectorAll('.tx-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var req = (state.transactionRequests || []).find(function (x) { return String(x.id) === String(btn.getAttribute('data-id')); });
        if (!req) return;
        document.getElementById('txEditId').value = req.id;
        document.getElementById('txFormTitle').textContent = 'Edit / Resubmit ' + (req.request_code || ('#' + req.id));
        document.getElementById('txMemberSelect').value = String(req.member_id || '');
        populateTxAccountDropdown(req.member_id, req.account_id);
        document.getElementById('txServiceSelect').value = req.service_code || 'secure_savings';
        document.getElementById('txTypeSelect').value = req.transaction_type || 'DEPOSIT';
        document.getElementById('txAmountInput').value = req.amount || '';
        document.getElementById('txChannelSelect').value = req.proposed_channel || 'CASH';
        syncTxChannelFields();
        var payPhoneEl = document.getElementById('txPaymentPhoneInput');
        var bankAccEl = document.getElementById('txBankAccInput');
        var bankNameEl = document.getElementById('txBankNameInput');
        var intakeStr = String(req.intake_reference || '');
        var momoMatch = intakeStr.match(/MoMo:\s*([^|]+)/i);
        var bankMatch = intakeStr.match(/Bank Acc:\s*([^|]+)/i);
        if (payPhoneEl) payPhoneEl.value = req.payment_phone || (momoMatch ? momoMatch[1].trim() : '');
        if (bankAccEl) bankAccEl.value = req.bank_account_no || (bankMatch ? bankMatch[1].trim() : '');
        if (bankNameEl) bankNameEl.value = req.bank_name || '';
        document.getElementById('txBeneficiaryInput').value = req.proposed_beneficiary || '';
        document.getElementById('txIntakeRefInput').value = intakeStr;
        document.getElementById('txPurposeInput').value = req.purpose || '';
        var rawDocs = req.supporting_docs || req.supporting_docs_json || '';
        if (typeof rawDocs === 'string' && rawDocs.trim().charAt(0) === '[') {
          try {
            var parsedDocs = JSON.parse(rawDocs);
            if (Array.isArray(parsedDocs)) rawDocs = parsedDocs.join(', ');
          } catch (_e) {}
        } else if (Array.isArray(rawDocs)) {
          rawDocs = rawDocs.join(', ');
        }
        document.getElementById('txDocsInput').value = rawDocs;
        var txTeamEl = document.getElementById('txServiceTeamSelect');
        if (txTeamEl && req.service_team) txTeamEl.value = req.service_team;
        document.getElementById('txCancelEditBtn').style.display = 'inline-flex';
        updateTxSummaryCard();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    tbody.querySelectorAll('.v2-open-receipt-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openReceiptModal(btn.getAttribute('data-receipt'));
      });
    });
  }

  function submitTxRequest(isSubmit) {
    var editId = document.getElementById('txEditId').value;
    var memSel = document.getElementById('txMemberSelect');
    if (!memSel || !memSel.value) {
      showToast('Select or provision a client first before submitting a transaction request.', true);
      return;
    }
    var accSel = document.getElementById('txAccountSelect');
    var accOpt = accSel && accSel.selectedOptions ? accSel.selectedOptions[0] : null;
    var txTeamEl = document.getElementById('txServiceTeamSelect');
    var chan = String((document.getElementById('txChannelSelect') || {}).value || 'CASH').toUpperCase();
    var payPhone = ((document.getElementById('txPaymentPhoneInput') || {}).value || '').trim();
    var bankAccNo = ((document.getElementById('txBankAccInput') || {}).value || '').trim();
    var bankName = ((document.getElementById('txBankNameInput') || {}).value || '').trim();

    if (isSubmit && chan === 'MOMO' && payPhone.replace(/\D/g, '').length < 9) {
      showToast('Enter the Mobile Money phone number for Mobile Money transactions.', true);
      return;
    }
    if (isSubmit && chan === 'BANK' && bankAccNo.length < 4) {
      showToast('Enter the Bank Account Number for Bank Transfer transactions.', true);
      return;
    }

    var payload = {
      member_id: Number(memSel.value),
      account_id: accSel && accSel.value ? Number(accSel.value) : null,
      account_number: accOpt ? (accOpt.getAttribute('data-num') || '') : '',
      service_code: document.getElementById('txServiceSelect').value,
      service_team: txTeamEl ? txTeamEl.value : '',
      transaction_type: document.getElementById('txTypeSelect').value,
      amount: Math.round(Number(document.getElementById('txAmountInput').value)),
      purpose: document.getElementById('txPurposeInput').value.trim(),
      proposed_beneficiary: document.getElementById('txBeneficiaryInput').value.trim(),
      proposed_channel: chan,
      payment_phone: chan === 'MOMO' ? payPhone : '',
      bank_account_no: chan === 'BANK' ? bankAccNo : '',
      bank_name: chan === 'BANK' ? bankName : '',
      supporting_docs: document.getElementById('txDocsInput').value.trim(),
      intake_reference: document.getElementById('txIntakeRefInput').value.trim(),
      submit: !!isSubmit
    };

    var url = editId ? '/api/staff/transaction-requests/' + encodeURIComponent(editId) : '/api/staff/transaction-requests';
    var method = editId ? 'PUT' : 'POST';
    apiFetch(url, { method: method, body: JSON.stringify(payload) })
      .then(function (res) {
        var r = res.request || {};
        var isSimpleDirect = String(r.status || '') === 'APPROVED_AWAITING_FINANCE' || String(r.status || '') === 'APPROVED_PENDING_EXECUTION';
        showToast(
          (isSubmit ? 'Submitted ' : 'Saved draft ') + (r.request_code || '') + (isSimpleDirect ? ' (Simple tx routed directly to Finance; Manager notified).' : '. Ledger impact: NONE until Finance posts.'),
          false
        );
        document.getElementById('txRequestForm').reset();
        document.getElementById('txEditId').value = '';
        document.getElementById('txFormTitle').textContent = 'Initiate Transaction Request';
        document.getElementById('txCancelEditBtn').style.display = 'none';
        syncTxChannelFields();
        populateTxAccountDropdown(memSel.value);
        loadOverview();
      })
      .catch(function (err) { showToast(err.message, true); });
  }

  function renderOpenAccount() {
    var memSel = document.getElementById('oaMemberSelect');
    if (memSel) {
      var prev = memSel.value;
      memSel.innerHTML = '<option value="">-- Register New Client Profile --</option>' + (state.members || []).map(function (m) {
        return '<option value="' + site.escapeHtml(m.id) + '">' + site.escapeHtml(m.name + ' (' + m.phone + ')') + '</option>';
      }).join('');
      if (prev) memSel.value = prev;
    }

    var tbody = document.getElementById('oaApplicationsBody');
    if (!tbody) return;
    var role = state.staffUser ? String(state.staffUser.role || '').toLowerCase() : '';
    var oaQ = ((document.getElementById('oaSearchInput') || {}).value || '').trim().toLowerCase();
    var oaSt = ((document.getElementById('oaStatusFilter') || {}).value || 'all').toUpperCase();
    var apps = (state.accountApplications || []).filter(function (a) {
      var ast = String(a.status || '').toUpperCase();
      var stOk = oaSt === 'ALL' || ast === oaSt || (oaSt === 'PENDING_MANAGER_APPROVAL' && ast === 'PENDING_MANAGER');
      var qOk = !oaQ ||
        String(a.full_legal_name || '').toLowerCase().indexOf(oaQ) !== -1 ||
        String(a.application_code || '').toLowerCase().indexOf(oaQ) !== -1 ||
        String(a.primary_phone || '').toLowerCase().indexOf(oaQ) !== -1 ||
        String(a.national_id || '').toLowerCase().indexOf(oaQ) !== -1;
      return stOk && qOk;
    });
    var oaMeta = document.getElementById('oaCountMeta');
    if (oaMeta) oaMeta.textContent = apps.length + ' apps';

    tbody.innerHTML = apps.map(function (a) {
      var btns = [];
      if ((a.status === 'DRAFT' || a.status === 'RETURNED_FOR_CORRECTION') && (role === 'operations' || role === 'manager' || isMdAdmin(role))) {
        btns.push('<button type="button" class="btn btn-outline btn-sm oa-edit-btn" data-id="' + site.escapeHtml(a.id) + '">Edit</button>');
      }
      var isPendingReview = (a.status === 'PENDING_MANAGER_APPROVAL' || a.status === 'PENDING_MANAGER') && (role === 'manager' || isMdAdmin(role));
      if (isPendingReview) {
        btns.push('<button type="button" class="btn btn-accent btn-sm oa-review-btn" data-decision="approve" data-id="' + site.escapeHtml(a.id) + '">Approve</button>');
        btns.push('<button type="button" class="btn btn-outline btn-sm oa-review-btn" data-decision="return" data-id="' + site.escapeHtml(a.id) + '">Return</button>');
        btns.push('<button type="button" class="btn btn-danger btn-sm oa-review-btn" data-decision="reject" data-id="' + site.escapeHtml(a.id) + '">Reject</button>');
      }
      if (a.status === 'APPROVED_PENDING_SETUP' && (role === 'operations' || role === 'manager' || isMdAdmin(role))) {
        btns.push('<button type="button" class="btn btn-primary btn-sm oa-activate-btn" data-id="' + site.escapeHtml(a.id) + '">Activate Account</button>');
      }
      var selfSignupTag = a.signup_source === 'self_signup'
        ? '<div style="margin-top:4px;"><span class="role-tag status-info">Self-Signup' + (a.auth_provider === 'google' ? ' &middot; Google' : '') + '</span></div>'
        : a.signup_source === 'client_portal'
          ? '<div style="margin-top:4px;"><span class="role-tag status-info">Client Portal</span></div>'
          : a.signup_source === 'bulk_import'
            ? '<div style="margin-top:4px;"><span class="role-tag status-ok">Bulk Import</span></div>'
            : '';
      var inlineFeedbackInput = isPendingReview
        ? '<input type="text" class="oa-feedback-input" data-id="' + site.escapeHtml(a.id) + '" placeholder="Feedback / reason for client..." style="width:100%;min-width:150px;margin-bottom:6px;padding:6px 8px;font-size:0.78rem;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--surface-input);color:var(--text-main);" />'
        : '';
      var fbText = a.review_feedback || a.review_reason || a.rejection_reason || '';
      var extraDetails = [a.occupation, a.alternative_contact ? 'Alt: ' + a.alternative_contact : '', a.service_team ? formatTeamLabel(a.service_team) : ''].filter(Boolean).join(' · ');
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(a.application_code || ('APP-' + a.id)) + '</strong>' + selfSignupTag + '</td>' +
          '<td><strong>' + site.escapeHtml(a.full_legal_name) + '</strong>' + (a.address_location ? '<div style="font-size:0.76rem;color:var(--text-muted);">' + site.escapeHtml(a.address_location) + '</div>' : '') + (extraDetails ? '<div style="font-size:0.74rem;color:var(--text-muted);">' + site.escapeHtml(extraDetails) + '</div>' : '') + '</td>' +
          '<td>' + site.escapeHtml(a.primary_phone) + (a.email ? '<div style="font-size:0.76rem;color:var(--text-muted);">' + site.escapeHtml(a.email) + '</div>' : '') + '<div style="font-size:0.76rem;color:var(--text-muted);">NIN: ' + site.escapeHtml(a.national_id || '--') + '</div></td>' +
          '<td>' + site.escapeHtml(a.product_type) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(a.generated_account_number || '--') + '</td>' +
          '<td>' + statusTagHtml(a.status) + (fbText ? '<div style="font-size:0.76rem;color:var(--text-muted);margin-top:4px;">' + site.escapeHtml(fbText) + '</div>' : '') + '</td>' +
          '<td>' + inlineFeedbackInput + '<div class="table-actions">' + (btns.join('') || '--') + '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="7">No account applications recorded.</td></tr>';

    tbody.querySelectorAll('.oa-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var a = apps.find(function (x) { return String(x.id) === String(btn.getAttribute('data-id')); });
        if (!a) return;
        document.getElementById('oaEditAppId').value = a.id;
        document.getElementById('oaMemberSelect').value = a.member_id ? String(a.member_id) : '';
        document.getElementById('oaProductType').value = a.product_type || 'Secure Savings';
        var oaTeamEl = document.getElementById('oaServiceTeam');
        if (oaTeamEl && a.service_team) oaTeamEl.value = a.service_team;
        document.getElementById('oaFullName').value = a.full_legal_name || '';
        document.getElementById('oaPhone').value = a.primary_phone || '';
        document.getElementById('oaAltContact').value = a.alternative_contact || '';
        document.getElementById('oaNationalId').value = a.national_id || '';
        document.getElementById('oaAddress').value = a.address_location || '';
        document.getElementById('oaOccupation').value = a.occupation || '';
        document.getElementById('oaKycId').checked = !!a.kyc_id_captured;
        document.getElementById('oaKycDetails').checked = !!a.kyc_details_checked;
        document.getElementById('oaTerms').checked = !!a.terms_accepted;
        document.getElementById('oaCommPref').checked = !!a.comm_pref_recorded;
        document.getElementById('oaPrefChannel').value = a.preferred_channel || 'SMS';
        document.getElementById('oaSmsOptIn').checked = a.sms_opt_in !== false;
        document.getElementById('oaWaOptIn').checked = !!a.whatsapp_opt_in;
        document.getElementById('oaCancelEditBtn').style.display = 'inline-flex';
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    tbody.querySelectorAll('.oa-review-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var appId = btn.getAttribute('data-id');
        var decision = btn.getAttribute('data-decision');
        var fbIn = tbody.querySelector('.oa-feedback-input[data-id="' + appId + '"]');
        var noteText = fbIn ? fbIn.value.trim() : '';
        if ((decision === 'return' || decision === 'reject') && noteText.length < 4) {
          noteText = 'Returned/Rejected by Manager (' + decision.toUpperCase() + ') — please verify submitted details.';
        }
        apiFetch('/api/staff/account-applications/' + encodeURIComponent(appId) + '/review', {
          method: 'POST',
          body: JSON.stringify({ decision: decision, reason: noteText, review_feedback: noteText })
        })
          .then(function (res) {
            var gen = res && res.application && res.application.generated_account_number;
            showToast('Account application ' + decision + (gen ? ' — Generated Account # ' + gen : '') + '.', false);
            loadOverview();
          })
          .catch(function (err) { showToast(err.message, true); });
      });
    });

    tbody.querySelectorAll('.oa-activate-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var appId = btn.getAttribute('data-id');
        btn.disabled = true;
        apiFetch('/api/staff/account-applications/' + encodeURIComponent(appId) + '/activate', {
          method: 'POST',
          body: JSON.stringify({})
        })
          .then(function (res) {
            var acc = res && res.account;
            var sms = res && res.welcomeNotification;
            var smsStatusText = (sms && (sms.smsStatus || sms.whatsappStatus || sms.status)) || 'SENT';
            showToast(
              'Activated account ' + ((acc && acc.account_number) || '') + ' at UGX 0. Welcome SMS (' + smsStatusText + ', password-free) queued.',
              false
            );
            loadOverview();
          })
          .catch(function (err) {
            btn.disabled = false;
            showToast(err.message, true);
          });
      });
    });
  }

  function submitAccountApp(isSubmit) {
    var editId = document.getElementById('oaEditAppId').value;
    var memVal = document.getElementById('oaMemberSelect').value;
    var oaTeamEl = document.getElementById('oaServiceTeam');
    var payload = {
      member_id: memVal ? Number(memVal) : null,
      product_type: document.getElementById('oaProductType').value,
      service_team: oaTeamEl ? oaTeamEl.value : '',
      full_legal_name: document.getElementById('oaFullName').value.trim(),
      primary_phone: document.getElementById('oaPhone').value.trim(),
      alternative_contact: document.getElementById('oaAltContact').value.trim(),
      national_id: document.getElementById('oaNationalId').value.trim(),
      address_location: document.getElementById('oaAddress').value.trim(),
      occupation: document.getElementById('oaOccupation').value.trim(),
      kyc_id_captured: document.getElementById('oaKycId').checked,
      kyc_details_checked: document.getElementById('oaKycDetails').checked,
      terms_accepted: document.getElementById('oaTerms').checked,
      comm_pref_recorded: document.getElementById('oaCommPref').checked,
      preferred_channel: document.getElementById('oaPrefChannel').value,
      sms_opt_in: document.getElementById('oaSmsOptIn').checked,
      whatsapp_opt_in: document.getElementById('oaWaOptIn').checked,
      submit: !!isSubmit
    };
    var url = editId ? '/api/staff/account-applications/' + encodeURIComponent(editId) : '/api/staff/account-applications';
    var method = editId ? 'PUT' : 'POST';
    apiFetch(url, { method: method, body: JSON.stringify(payload) })
      .then(function (res) {
        showToast('Account application ' + ((res.application && res.application.application_code) || '') + (isSubmit ? ' submitted for Manager approval.' : ' saved as draft.'), false);
        document.getElementById('openAccountForm').reset();
        document.getElementById('oaEditAppId').value = '';
        document.getElementById('oaCancelEditBtn').style.display = 'none';
        loadOverview();
      })
      .catch(function (err) { showToast(err.message, true); });
  }

  function formatCountdownDisplay(isoStr) {
    var ts = Date.parse(String(isoStr || ''));
    if (!Number.isFinite(ts)) return { text: '--', cls: '' };
    var diff = ts - Date.now();
    if (diff <= 0) return { text: 'Due / Started', cls: 'is-due' };
    var totalSec = Math.floor(diff / 1000);
    var days = Math.floor(totalSec / 86400);
    var hrs = Math.floor((totalSec % 86400) / 3600);
    var mins = Math.floor((totalSec % 3600) / 60);
    var secs = totalSec % 60;
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    var label = (days > 0 ? days + 'd ' : '') + pad(hrs) + 'h ' + pad(mins) + 'm ' + pad(secs) + 's';
    return { text: label, cls: diff <= 86400000 ? 'is-urgent' : '' };
  }

  function refreshAllAppointmentCountdowns() {
    document.querySelectorAll('.apt-countdown[data-ts]').forEach(function (el) {
      var res = formatCountdownDisplay(el.getAttribute('data-ts'));
      el.textContent = res.text;
      el.classList.remove('is-due', 'is-urgent');
      if (res.cls) el.classList.add(res.cls);
    });
  }

  function startAppointmentCountdownTimer() {
    if (aptCountdownTimer) return;
    aptCountdownTimer = setInterval(refreshAllAppointmentCountdowns, 1000);
  }

  function deriveTeamClient(item) {
    var explicit = String((item && item.service_team) || '').trim().toLowerCase();
    if (['smart_loans', 'savings', 'investments', 'advisory', 'smart_cycles'].indexOf(explicit) !== -1) return explicit;
    var raw = String((item && (item.service_code || item.product_type || item.service_type || item.request_type)) || '').toLowerCase();
    if (raw.indexOf('loan') !== -1) return 'smart_loans';
    if (raw.indexOf('cycle') !== -1) return 'smart_cycles';
    if (raw.indexOf('invest') !== -1) return 'investments';
    if (raw.indexOf('advis') !== -1 || raw.indexOf('consult') !== -1 || raw.indexOf('partner') !== -1) return 'advisory';
    return 'savings';
  }

  function renderOpsDesk() {
    var inbound = [];
    (state.transactionRequests || []).forEach(function (t) {
      inbound.push({
        code: t.request_code || ('REQ-' + t.id),
        team: deriveTeamClient(t),
        client: t.member_name || 'Client',
        sub: t.member_phone || t.account_number || '',
        cat: (t.transaction_type || '').replace(/_/g, ' ') + ' · ' + (t.proposed_channel || ''),
        amount: site.formatUGX(t.amount || 0),
        status: t.status || 'SUBMITTED',
        date: String(t.created_at || '').slice(0, 16).replace('T', ' ')
      });
    });
    (state.accountApplications || []).forEach(function (a) {
      inbound.push({
        code: a.application_code || ('APP-' + a.id),
        team: deriveTeamClient(a),
        client: a.full_legal_name || 'Applicant',
        sub: a.primary_phone || '',
        cat: 'Account Application · ' + (a.product_type || ''),
        amount: 'UGX 0 (Opening)',
        status: a.status || 'DRAFT',
        date: String(a.created_at || '').slice(0, 16).replace('T', ' ')
      });
    });
    (state.advisoryEnquiries || []).forEach(function (e) {
      inbound.push({
        code: e.enquiry_code || ('ENQ-' + e.id),
        team: 'advisory',
        client: e.applicant_name || 'Enquirer',
        sub: e.applicant_phone || '',
        cat: e.reporting_category || e.service_type || 'Advisory',
        amount: '--',
        status: e.status || 'NEW',
        date: String(e.created_at || '').slice(0, 16).replace('T', ' ')
      });
    });

    var counts = { all: inbound.length, smart_loans: 0, savings: 0, investments: 0, advisory: 0, smart_cycles: 0 };
    inbound.forEach(function (item) {
      if (counts[item.team] !== undefined) counts[item.team] += 1;
    });
    var cntMap = {
      opsTeamCountAll: counts.all,
      opsTeamCountLoans: counts.smart_loans,
      opsTeamCountSavings: counts.savings,
      opsTeamCountInv: counts.investments,
      opsTeamCountAdv: counts.advisory,
      opsTeamCountCyc: counts.smart_cycles
    };
    Object.keys(cntMap).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = String(cntMap[id]);
    });

    var filteredInbound = inbound.filter(function (x) {
      return activeOpsTeam === 'all' || x.team === activeOpsTeam;
    });
    var inBody = document.getElementById('opsTeamInboundBody');
    if (inBody) {
      inBody.innerHTML = filteredInbound.slice(0, 80).map(function (row) {
        return (
          '<tr>' +
            '<td><strong class="font-mono-num">' + site.escapeHtml(row.code) + '</strong><div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(formatTeamLabel(row.team)) + '</div></td>' +
            '<td><strong>' + site.escapeHtml(row.client) + '</strong><div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(row.sub) + '</div></td>' +
            '<td>' + site.escapeHtml(row.cat) + '</td>' +
            '<td class="tabular-nums">' + site.escapeHtml(row.amount) + '</td>' +
            '<td>' + statusTagHtml(row.status) + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(row.date || '--') + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6">No inbound requests assigned to this team yet.</td></tr>';
    }

    var aptBody = document.getElementById('opsAppointmentsBody');
    if (aptBody) {
      var apts = state.scheduledAppointments || [];
      aptBody.innerHTML = apts.map(function (apt) {
        var c = formatCountdownDisplay(apt.scheduled_for);
        var mgrInfo = apt.confirmed_by_name
          ? 'Confirmed by ' + apt.confirmed_by_name + (apt.manager_notes ? ' · ' + apt.manager_notes : '')
          : (apt.manager_notes || 'Pending Manager confirmation');
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(apt.appointment_code || ('APT-' + apt.id)) + '</strong></td>' +
            '<td><strong>' + site.escapeHtml(apt.client_name) + '</strong><div style="font-size:0.76rem;color:var(--text-muted);">' + site.escapeHtml(apt.client_phone) + '</div></td>' +
            '<td>' + site.escapeHtml(apt.topic) + '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(apt.consultation_type || 'Advisory') + '</div></td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(apt.scheduled_for || '').replace('T', ' ').slice(0, 16)) + '</td>' +
            '<td><span class="apt-countdown ' + c.cls + '" data-ts="' + site.escapeHtml(apt.scheduled_for || '') + '">' + site.escapeHtml(c.text) + '</span></td>' +
            '<td>' + statusTagHtml(apt.status || 'SCHEDULED') + '</td>' +
            '<td style="font-size:0.8rem;color:var(--text-secondary);">' + site.escapeHtml(mgrInfo) + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No advisory appointments scheduled yet.</td></tr>';
      startAppointmentCountdownTimer();
    }

    var opsTasksBody = document.getElementById('opsTasksBody');
    if (opsTasksBody) {
      var myOpsTasks = (state.staffTasks || []).filter(function (tk) {
        var myId = state.staffUser ? Number(state.staffUser.id) : 0;
        var d = String(tk.assigned_department || '').toLowerCase();
        return Number(tk.assigned_to_id || 0) === myId || d === 'operations' || !d;
      });
      opsTasksBody.innerHTML = myOpsTasks.map(function (tk) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(tk.task_code || ('TSK-' + tk.id)) + '</strong></td>' +
            '<td><strong>' + site.escapeHtml(tk.title) + '</strong><div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(tk.details || '') + '</div></td>' +
            '<td>' + site.escapeHtml(tk.assigned_to_name || 'Operations') + '</td>' +
            '<td><strong>' + site.escapeHtml(tk.priority || 'NORMAL') + '</strong><div class="font-mono-num" style="font-size:0.76rem;color:var(--text-muted);">Due: ' + site.escapeHtml(tk.due_date || '--') + '</div></td>' +
            '<td>' + statusTagHtml(tk.status || 'OPEN') + '</td>' +
            '<td>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' +
                '<select class="ops-task-status-sel" data-id="' + site.escapeHtml(tk.id) + '" style="min-height:32px;padding:4px 6px;font-size:0.78rem;">' +
                  '<option value="OPEN"' + (tk.status === 'OPEN' ? ' selected' : '') + '>OPEN</option>' +
                  '<option value="IN_PROGRESS"' + (tk.status === 'IN_PROGRESS' ? ' selected' : '') + '>IN PROGRESS</option>' +
                  '<option value="FOLLOW_UP"' + (tk.status === 'FOLLOW_UP' ? ' selected' : '') + '>FOLLOW UP</option>' +
                  '<option value="DONE"' + (tk.status === 'DONE' ? ' selected' : '') + '>DONE</option>' +
                '</select>' +
                '<input type="text" class="ops-task-note-in" data-id="' + site.escapeHtml(tk.id) + '" value="' + site.escapeHtml(tk.follow_up_notes || '') + '" placeholder="Follow-up note..." style="min-width:130px;padding:4px 6px;font-size:0.78rem;" />' +
                '<button type="button" class="btn btn-primary btn-sm ops-task-save-btn" data-id="' + site.escapeHtml(tk.id) + '">Update</button>' +
              '</div>' +
            '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6">No Operations duties assigned yet.</td></tr>';

      opsTasksBody.querySelectorAll('.ops-task-save-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var tid = btn.getAttribute('data-id');
          var stEl = opsTasksBody.querySelector('.ops-task-status-sel[data-id="' + tid + '"]');
          var noteEl = opsTasksBody.querySelector('.ops-task-note-in[data-id="' + tid + '"]');
          btn.disabled = true;
          apiFetch('/api/staff/tasks/' + encodeURIComponent(tid), {
            method: 'PUT',
            body: JSON.stringify({ status: stEl ? stEl.value : 'IN_PROGRESS', follow_up_notes: noteEl ? noteEl.value.trim() : '' })
          }).then(function () {
            showToast('Task status & follow-up updated.', false);
            loadOverview();
          }).catch(function (err) {
            btn.disabled = false;
            showToast(err.message, true);
          });
        });
      });
    }
  }

  function renderManagerQueue() {
    var simpleLimit = Number((state.opsLimits && state.opsLimits.finance_simple_tx_limit) || 1000000);
    var expLimit = Number((state.opsLimits && state.opsLimits.manager_expense_limit) || 1000000);
    var simpleLimEl = document.getElementById('mgrSimpleLimitText');
    if (simpleLimEl) simpleLimEl.textContent = site.formatUGX(simpleLimit);
    var expLimEl = document.getElementById('mgrExpenseLimitText');
    if (expLimEl) expLimEl.textContent = site.formatUGX(expLimit);

    var tbody = document.getElementById('mgrQueueBody');
    if (tbody) {
      var mgrQ = ((document.getElementById('mgrQueueSearchInput') || {}).value || '').trim().toLowerCase();
      var queue = (state.transactionRequests || []).filter(function (r) {
        var stOk = r.status === 'SUBMITTED' || r.status === 'PENDING' || r.status === 'RETURNED_FOR_CORRECTION';
        var qOk = !mgrQ ||
          String(r.request_code || '').toLowerCase().indexOf(mgrQ) !== -1 ||
          String(r.member_name || '').toLowerCase().indexOf(mgrQ) !== -1;
        return stOk && qOk;
      });
      var mgrMeta = document.getElementById('mgrQueueCountMeta');
      if (mgrMeta) mgrMeta.textContent = queue.length + ' pending';
      var pendingSubCnt = document.getElementById('mgrPendingSubCount');
      if (pendingSubCnt) pendingSubCnt.textContent = String(queue.length);

      tbody.innerHTML = queue.map(function (r) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(r.request_code || ('REQ-' + r.id)) + '</strong></td>' +
            '<td>' + site.escapeHtml(r.maker_name || 'Operations') + (r.service_team ? '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(formatTeamLabel(r.service_team)) + '</div>' : '') + '</td>' +
            '<td>' + site.escapeHtml(r.member_name) + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.account_number || r.member_phone || '') + '</div></td>' +
            '<td>' + site.escapeHtml(r.service_code) + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.transaction_type) + '</div></td>' +
            '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount) + '</strong></td>' +
            '<td>' + site.escapeHtml(r.proposed_channel + ' · ' + r.proposed_beneficiary) + '</td>' +
            '<td>' + statusTagHtml(r.status) + '</td>' +
            '<td><button type="button" class="btn btn-primary btn-sm mgr-open-review-btn" data-id="' + site.escapeHtml(r.id) + '">Review</button></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="8">No pending high-value transaction requests in Manager Approvals Queue.</td></tr>';

      tbody.querySelectorAll('.mgr-open-review-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var req = (state.transactionRequests || []).find(function (x) { return String(x.id) === String(btn.getAttribute('data-id')); });
          if (!req) return;
          var panel = document.getElementById('mgrDecisionPanel');
          document.getElementById('mgrDecRequestId').value = req.id;
          document.getElementById('mgrDecTitle').textContent = 'Review ' + (req.request_code || ('#' + req.id));
          document.getElementById('mgrDecReason').value = '';
          var overrideInput = document.getElementById('mgrOverrideReason');
          if (overrideInput) overrideInput.value = '';
          var isSelfMaker = state.staffUser && String(req.maker_id) === String(state.staffUser.id);
          var isAdmin = state.staffUser && isMdAdmin(state.staffUser.role);
          var ovWrap = document.getElementById('mgrOverrideWrap');
          if (ovWrap) ovWrap.style.display = (isSelfMaker && isAdmin) ? 'block' : 'none';
          document.getElementById('mgrDecSummary').innerHTML =
            '<strong>Client:</strong> ' + site.escapeHtml(req.member_name) + ' (' + site.escapeHtml(req.account_number || req.member_phone) + ')<br>' +
            '<strong>Amount:</strong> ' + site.formatUGX(req.amount) + ' · <strong>Channel:</strong> ' + site.escapeHtml(req.proposed_channel) + ' · <strong>Beneficiary:</strong> ' + site.escapeHtml(req.proposed_beneficiary) + '<br>' +
            '<strong>Purpose:</strong> ' + site.escapeHtml(req.purpose || '--') + '<br>' +
            '<strong>Maker:</strong> ' + site.escapeHtml(req.maker_name || '--') +
            (isSelfMaker ? ' <span style="color:var(--danger-text);font-weight:700;">(Self-approval blocked by Maker-Checker unless Admin override is logged)</span>' : '');
          panel.style.display = 'block';
          panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      });
    }

    var simpleBody = document.getElementById('mgrSimpleTxBody');
    if (simpleBody) {
      var sQ = ((document.getElementById('mgrSimpleSearchInput') || {}).value || '').trim().toLowerCase();
      var simpleRows = (state.transactionRequests || []).filter(function (r) {
        var tier = String(r.routing_tier || '').toUpperCase();
        var isSimple = tier === 'SIMPLE_DIRECT_FINANCE' || (Number(r.amount || 0) <= simpleLimit && ['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'EXECUTED_POSTED'].indexOf(r.status) !== -1);
        if (!isSimple) return false;
        if (!sQ) return true;
        return String(r.request_code || '').toLowerCase().indexOf(sQ) !== -1 ||
          String(r.member_name || '').toLowerCase().indexOf(sQ) !== -1 ||
          String(r.service_team || '').toLowerCase().indexOf(sQ) !== -1;
      });
      var simpleCntEl = document.getElementById('mgrSimpleSubCount');
      if (simpleCntEl) simpleCntEl.textContent = String(simpleRows.length);
      simpleBody.innerHTML = simpleRows.map(function (r) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(r.request_code || ('REQ-' + r.id)) + '</strong></td>' +
            '<td>' + site.escapeHtml(formatTeamLabel(r.service_team || deriveTeamClient(r))) + '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(r.maker_name || 'Ops') + '</div></td>' +
            '<td>' + site.escapeHtml(r.member_name || '') + '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(r.account_number || r.member_phone || '') + '</div></td>' +
            '<td>' + site.escapeHtml(r.service_code || '') + '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(r.transaction_type || '') + '</div></td>' +
            '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount || 0) + '</strong></td>' +
            '<td>' + statusTagHtml(r.status) + (r.receipt_number ? '<div class="font-mono-num" style="font-size:0.75rem;margin-top:4px;">' + site.escapeHtml(r.receipt_number) + '</div>' : '') + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(r.created_at || '').slice(0, 16).replace('T', ' ')) + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No simple direct-to-Finance transactions yet.</td></tr>';
    }

    var mgrAptBody = document.getElementById('mgrAppointmentsBody');
    if (mgrAptBody) {
      var apts = state.scheduledAppointments || [];
      var aptCnt = document.getElementById('mgrAptSubCount');
      if (aptCnt) aptCnt.textContent = String(apts.length);
      mgrAptBody.innerHTML = apts.map(function (apt) {
        var c = formatCountdownDisplay(apt.scheduled_for);
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(apt.appointment_code || ('APT-' + apt.id)) + '</strong></td>' +
            '<td><strong>' + site.escapeHtml(apt.client_name) + '</strong><div style="font-size:0.76rem;color:var(--text-muted);">' + site.escapeHtml(apt.client_phone) + '</div></td>' +
            '<td>' + site.escapeHtml(apt.topic) + '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(apt.consultation_type || 'Advisory') + '</div></td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(apt.scheduled_for || '').replace('T', ' ').slice(0, 16)) + '</td>' +
            '<td><span class="apt-countdown ' + c.cls + '" data-ts="' + site.escapeHtml(apt.scheduled_for || '') + '">' + site.escapeHtml(c.text) + '</span></td>' +
            '<td>' + statusTagHtml(apt.status || 'SCHEDULED') + (apt.confirmed_by_name ? '<div style="font-size:0.73rem;color:var(--text-muted);">Confirmed: ' + site.escapeHtml(apt.confirmed_by_name) + '</div>' : '') + '</td>' +
            '<td><button type="button" class="btn btn-primary btn-sm mgr-edit-apt-btn" data-id="' + site.escapeHtml(apt.id) + '">Edit / Confirm</button></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No appointments scheduled by Operations yet.</td></tr>';
      startAppointmentCountdownTimer();

      mgrAptBody.querySelectorAll('.mgr-edit-apt-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var apt = apts.find(function (x) { return String(x.id) === String(btn.getAttribute('data-id')); });
          if (!apt) return;
          var panel = document.getElementById('mgrAptEditPanel');
          document.getElementById('mgrAptEditId').value = String(apt.id);
          document.getElementById('mgrAptEditTitle').textContent = 'Edit & Confirm ' + (apt.appointment_code || '') + ' — ' + (apt.client_name || '');
          var localVal = '';
          try {
            var d = new Date(apt.scheduled_for);
            if (!isNaN(d.getTime())) {
              var tzOff = d.getTimezoneOffset() * 60000;
              localVal = new Date(d.getTime() - tzOff).toISOString().slice(0, 16);
            }
          } catch (_e) {}
          document.getElementById('mgrAptEditWhen').value = localVal;
          document.getElementById('mgrAptEditStatus').value = apt.status === 'SCHEDULED' ? 'CONFIRMED' : (apt.status || 'CONFIRMED');
          document.getElementById('mgrAptEditTopic').value = apt.topic || '';
          document.getElementById('mgrAptEditNotes').value = apt.manager_notes || '';
          if (panel) {
            panel.style.display = 'block';
            panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        });
      });
    }

    var mgrExpBody = document.getElementById('mgrExpensesBody');
    if (mgrExpBody) {
      var exps = state.internalExpenses || [];
      var pendExpCnt = exps.filter(function (x) { return x.status === 'PENDING_MANAGER' || x.status === 'PENDING_MD_APPROVAL'; }).length;
      var expBadge = document.getElementById('mgrExpSubCount');
      if (expBadge) expBadge.textContent = String(pendExpCnt);
      var myRoleNorm = state.staffUser ? normalizeRole(state.staffUser.role) : 'operations';
      var amMdAdmin = isMdAdmin(state.staffUser && state.staffUser.role);
      mgrExpBody.innerHTML = exps.map(function (ex) {
        var needsMd = Number(ex.requires_md_approval || 0) === 1 || (String(ex.currency || 'UGX') === 'UGX' ? Number(ex.amount) > expLimit : true);
        var isPending = ex.status === 'PENDING_MANAGER' || ex.status === 'PENDING_MD_APPROVAL';
        var canApprove = isPending && (amMdAdmin || (myRoleNorm === 'manager' && !needsMd));
        var actHtml = '--';
        if (isPending) {
          if (canApprove) {
            actHtml = '<div class="table-actions">' +
              '<button type="button" class="btn btn-accent btn-sm mgr-exp-dec-btn" data-id="' + site.escapeHtml(ex.id) + '" data-dec="approve">Approve</button>' +
              '<button type="button" class="btn btn-danger btn-sm mgr-exp-dec-btn" data-id="' + site.escapeHtml(ex.id) + '" data-dec="reject">Reject</button>' +
            '</div>';
          } else {
            actHtml = '<span class="role-tag status-pending" title="Exceeds Manager limit">MD / Board First</span>';
          }
        }
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(ex.expense_code || ('EXP-' + ex.id)) + '</strong></td>' +
            '<td><strong>' + site.escapeHtml(ex.category) + '</strong><div style="font-size:0.76rem;color:var(--text-muted);">' + site.escapeHtml(ex.accounting_scope === 'STAFF' ? ((ex.staff_name || '') + ' (' + (ex.staff_code || '') + ')') : (ex.department_name || 'Department')) + '</div></td>' +
            '<td class="tabular-nums"><strong>' + site.escapeHtml(ex.currency || 'UGX') + ' ' + Number(ex.amount || 0).toLocaleString('en-US') + '</strong>' + (needsMd ? '<div style="font-size:0.72rem;color:var(--warning-text);">MD Approval Required</div>' : '') + '</td>' +
            '<td><div class="font-mono-num" style="font-size:0.78rem;">' + site.escapeHtml(ex.expense_date || '') + '</div><div>' + site.escapeHtml(ex.reason || '') + '</div></td>' +
            '<td>' + site.escapeHtml(ex.creator_name || '--') + '</td>' +
            '<td>' + statusTagHtml(ex.status) + (ex.approver_name ? '<div style="font-size:0.75rem;color:var(--text-muted);">By: ' + site.escapeHtml(ex.approver_name) + '</div>' : '') + '</td>' +
            '<td>' + actHtml + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No internal expenses logged yet.</td></tr>';

      mgrExpBody.querySelectorAll('.mgr-exp-dec-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var eid = btn.getAttribute('data-id');
          var dec = btn.getAttribute('data-dec');
          btn.disabled = true;
          apiFetch('/api/staff/internal-expenses/' + encodeURIComponent(eid) + '/approve', {
            method: 'POST',
            body: JSON.stringify({ decision: dec, reason: dec === 'approve' ? 'Approved within governance limit' : 'Rejected on review' })
          }).then(function () {
            showToast('Internal expense ' + dec + 'd.', false);
            loadOverview();
          }).catch(function (err) {
            btn.disabled = false;
            showToast(err.message, true);
          });
        });
      });
    }

    var taskStaffSel = document.getElementById('taskStaffSelect');
    if (taskStaffSel) {
      var prevTaskStaff = taskStaffSel.value;
      taskStaffSel.innerHTML = '<option value="">-- Whole Department --</option>' + (state.staffUsers || []).map(function (u) {
        return '<option value="' + site.escapeHtml(u.id) + '" data-dept="' + site.escapeHtml(normalizeRole(u.role)) + '">' + site.escapeHtml(u.name + ' (' + formatDeptLabel(u.role) + ')') + '</option>';
      }).join('');
      if (prevTaskStaff) taskStaffSel.value = prevTaskStaff;
    }

    var mgrTasksBody = document.getElementById('mgrTasksBody');
    if (mgrTasksBody) {
      var tasks = state.staffTasks || [];
      mgrTasksBody.innerHTML = tasks.map(function (tk) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(tk.task_code || ('TSK-' + tk.id)) + '</strong></td>' +
            '<td><strong>' + site.escapeHtml(tk.title) + '</strong><div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(tk.details || '') + '</div></td>' +
            '<td>' + site.escapeHtml(tk.assigned_to_name || 'Department Team') + '<div style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(formatDeptLabel(tk.assigned_department || 'operations')) + '</div></td>' +
            '<td><strong>' + site.escapeHtml(tk.priority || 'NORMAL') + '</strong><div class="font-mono-num" style="font-size:0.76rem;color:var(--text-muted);">Due: ' + site.escapeHtml(tk.due_date || '--') + '</div></td>' +
            '<td>' + statusTagHtml(tk.status || 'OPEN') + '</td>' +
            '<td>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' +
                '<select class="mgr-task-status-sel" data-id="' + site.escapeHtml(tk.id) + '" style="min-height:32px;padding:4px 6px;font-size:0.78rem;">' +
                  '<option value="OPEN"' + (tk.status === 'OPEN' ? ' selected' : '') + '>OPEN</option>' +
                  '<option value="IN_PROGRESS"' + (tk.status === 'IN_PROGRESS' ? ' selected' : '') + '>IN PROGRESS</option>' +
                  '<option value="FOLLOW_UP"' + (tk.status === 'FOLLOW_UP' ? ' selected' : '') + '>FOLLOW UP</option>' +
                  '<option value="DONE"' + (tk.status === 'DONE' ? ' selected' : '') + '>DONE</option>' +
                '</select>' +
                '<input type="text" class="mgr-task-note-in" data-id="' + site.escapeHtml(tk.id) + '" value="' + site.escapeHtml(tk.follow_up_notes || '') + '" placeholder="Follow-up note..." style="min-width:130px;padding:4px 6px;font-size:0.78rem;" />' +
                '<button type="button" class="btn btn-outline btn-sm mgr-task-save-btn" data-id="' + site.escapeHtml(tk.id) + '">Save</button>' +
              '</div>' +
            '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6">No staff duties or follow-ups assigned yet.</td></tr>';

      mgrTasksBody.querySelectorAll('.mgr-task-save-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var tid = btn.getAttribute('data-id');
          var stEl = mgrTasksBody.querySelector('.mgr-task-status-sel[data-id="' + tid + '"]');
          var noteEl = mgrTasksBody.querySelector('.mgr-task-note-in[data-id="' + tid + '"]');
          btn.disabled = true;
          apiFetch('/api/staff/tasks/' + encodeURIComponent(tid), {
            method: 'PUT',
            body: JSON.stringify({ status: stEl ? stEl.value : 'OPEN', follow_up_notes: noteEl ? noteEl.value.trim() : '' })
          }).then(function () {
            showToast('Staff task follow-up saved.', false);
            loadOverview();
          }).catch(function (err) {
            btn.disabled = false;
            showToast(err.message, true);
          });
        });
      });
    }
  }

  function renderInternalAccounts() {
    var expLimit = Number((state.opsLimits && state.opsLimits.manager_expense_limit) || 1000000);
    var limMeta = document.getElementById('ieManagerLimitMeta');
    if (limMeta) limMeta.textContent = site.formatUGX(expLimit);
    var ieDateEl = document.getElementById('ieDate');
    if (ieDateEl && !ieDateEl.value) ieDateEl.value = new Date().toISOString().split('T')[0];

    var stSel = document.getElementById('ieStaffSelect');
    if (stSel) {
      var prevVal = stSel.value;
      stSel.innerHTML = '<option value="">-- Select Staff Member --</option>' + (state.staffUsers || []).map(function (u) {
        return '<option value="' + site.escapeHtml(u.id) + '" data-code="' + site.escapeHtml(u.staff_code || '') + '" data-name="' + site.escapeHtml(u.name || '') + '" data-dept="' + site.escapeHtml(formatDeptLabel(u.role)) + '">' +
          site.escapeHtml((u.name || '') + ' [' + (u.staff_code || 'STAFF') + ' · ' + formatDeptLabel(u.role) + ']') + '</option>';
      }).join('');
      if (prevVal) stSel.value = prevVal;
    }

    var allExps = state.internalExpenses || [];
    var totEl = document.getElementById('ieTotalCount');
    if (totEl) totEl.textContent = String(allExps.length);
    var pendEl = document.getElementById('iePendingCount');
    if (pendEl) pendEl.textContent = String(allExps.filter(function (x) { return x.status === 'PENDING_MANAGER' || x.status === 'PENDING_MD_APPROVAL'; }).length);

    var q = ((document.getElementById('ieSearchInput') || {}).value || '').trim().toLowerCase();
    var filtered = allExps.filter(function (x) {
      if (!q) return true;
      return String(x.expense_code || '').toLowerCase().indexOf(q) !== -1 ||
        String(x.staff_code || '').toLowerCase().indexOf(q) !== -1 ||
        String(x.staff_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(x.category || '').toLowerCase().indexOf(q) !== -1 ||
        String(x.department_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(x.reason || '').toLowerCase().indexOf(q) !== -1;
    });

    var tbody = document.getElementById('internalExpensesBody');
    if (!tbody) return;
    var role = state.staffUser ? normalizeRole(state.staffUser.role) : '';
    var amMdAdmin = isMdAdmin(state.staffUser && state.staffUser.role);
    tbody.innerHTML = filtered.map(function (ex) {
      var exScope = ex.accounting_scope || ex.account_scope || 'DEPARTMENT';
      var exDept = ex.department_name || ex.department || 'Department';
      var exDate = ex.expense_date || ex.tx_date || '--';
      var exCreator = ex.creator_name || ex.created_by_name || '--';
      var exApprover = ex.approver_name || ex.approved_by_name || 'Pending';
      var targetLabel = exScope === 'STAFF'
        ? ((ex.staff_name || 'Staff') + ' [' + (ex.staff_code || '--') + ']')
        : exDept;
      var actions = [];
      if ((ex.status === 'PENDING_MANAGER' || ex.status === 'PENDING_MD_APPROVAL') && (amMdAdmin || (role === 'manager' && !Number(ex.requires_md_approval || 0)))) {
        actions.push('<button type="button" class="btn btn-accent btn-sm ie-approve-btn" data-id="' + site.escapeHtml(ex.id) + '" data-dec="approve">Approve</button>');
        actions.push('<button type="button" class="btn btn-danger btn-sm ie-approve-btn" data-id="' + site.escapeHtml(ex.id) + '" data-dec="reject">Reject</button>');
      }
      if (ex.status === 'APPROVED' && (role === 'finance' || amMdAdmin)) {
        actions.push('<button type="button" class="btn btn-primary btn-sm ie-post-btn" data-id="' + site.escapeHtml(ex.id) + '">Post Expense</button>');
      }
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(ex.expense_code || ('ACC-' + ex.id)) + '</strong></td>' +
          '<td><strong>' + site.escapeHtml(ex.category) + '</strong></td>' +
          '<td>' + site.escapeHtml(targetLabel) + '</td>' +
          '<td class="tabular-nums"><strong>' + site.escapeHtml(ex.currency || 'UGX') + ' ' + Number(ex.amount || 0).toLocaleString('en-US') + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(exDate) + '</td>' +
          '<td style="max-width:220px;">' + site.escapeHtml(ex.reason || '') + '</td>' +
          '<td>' + site.escapeHtml(exCreator) + '<div style="font-size:0.75rem;color:var(--text-muted);">Appr: ' + site.escapeHtml(exApprover) + '</div></td>' +
          '<td>' + statusTagHtml(ex.status) + '</td>' +
          '<td><div class="table-actions">' + (actions.join('') || '--') + '</div></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="9">No internal account entries recorded yet.</td></tr>';

    tbody.querySelectorAll('.ie-approve-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        apiFetch('/api/staff/internal-expenses/' + encodeURIComponent(btn.getAttribute('data-id')) + '/approve', {
          method: 'POST',
          body: JSON.stringify({ decision: btn.getAttribute('data-dec') })
        }).then(function () { showToast('Internal entry updated.', false); loadOverview(); })
          .catch(function (err) { btn.disabled = false; showToast(err.message, true); });
      });
    });

    tbody.querySelectorAll('.ie-post-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        apiFetch('/api/staff/internal-expenses/' + encodeURIComponent(btn.getAttribute('data-id')) + '/post', {
          method: 'POST',
          body: JSON.stringify({})
        }).then(function () { showToast('Internal expense posted to Accounts ledger.', false); loadOverview(); })
          .catch(function (err) { btn.disabled = false; showToast(err.message, true); });
      });
    });
  }

  function submitManagerDecision(decision) {
    var reqId = document.getElementById('mgrDecRequestId').value;
    var reason = document.getElementById('mgrDecReason').value.trim();
    var overrideReason = (document.getElementById('mgrOverrideReason') && document.getElementById('mgrOverrideReason').value.trim()) || '';
    if ((decision === 'return' || decision === 'reject') && reason.length < 3) {
      showToast('Please enter a review reason before returning or rejecting.', true);
      return;
    }
    apiFetch('/api/staff/transaction-requests/' + encodeURIComponent(reqId) + '/decision', {
      method: 'POST',
      body: JSON.stringify({ decision: decision, reason: reason, override_reason: overrideReason })
    })
      .then(function () {
        document.getElementById('mgrDecisionPanel').style.display = 'none';
        showToast(
          decision === 'approve'
            ? 'Approved and queued for Finance Execution (Receipt NOT issued yet; ledger unchanged).'
            : 'Transaction request marked ' + decision.toUpperCase() + '.',
          false
        );
        loadOverview();
      })
      .catch(function (err) { showToast(err.message, true); });
  }

  function updateFinanceChecklist(req) {
    var list = document.getElementById('finValidationChecklist');
    if (!list || !req) return;
    var chan = document.getElementById('finActualChannel').value;
    var txId = document.getElementById('finProviderTxId').value.trim();
    var evKey = document.getElementById('finEvidenceKey').value.trim();
    var actAmt = Math.round(Number(document.getElementById('finActualAmount').value || 0));
    var actBen = document.getElementById('finActualBeneficiary').value.trim().toLowerCase();
    var expBen = String(req.proposed_beneficiary || '').trim().toLowerCase();

    var amtMatch = actAmt === Math.round(Number(req.amount || 0)) && actAmt > 0;
    var benMatch = actBen && actBen === expBen;
    var proofOk = chan === 'CASH' ? !!evKey : !!txId;

    list.innerHTML =
      '<li class="' + (amtMatch ? 'ok' : 'warn') + '">' + (amtMatch ? 'Amount matches approved amount (' + site.formatUGX(req.amount) + ')' : 'Amount differs from approved ' + site.formatUGX(req.amount) + ' — triggers re-approval!') + '</li>' +
      '<li class="' + (benMatch ? 'ok' : 'warn') + '">' + (benMatch ? 'Beneficiary matches approved payee' : 'Beneficiary mismatch triggers re-approval!') + '</li>' +
      '<li class="' + (proofOk ? 'ok' : 'warn') + '">' + (proofOk ? (chan === 'CASH' ? 'Cash evidence slip recorded' : 'External provider transaction ID supplied') : (chan === 'CASH' ? 'Enter Cash Evidence Key to post CASH' : 'Enter unique Provider Transaction ID for ' + chan)) + '</li>';
  }

  function renderFinanceQueue() {
    var tbody = document.getElementById('finQueueBody');
    if (!tbody) return;
    var finQ = ((document.getElementById('finQueueSearchInput') || {}).value || '').trim().toLowerCase();
    var queue = (state.transactionRequests || []).filter(function (r) {
      var stOk = ['APPROVED_PENDING_EXECUTION', 'APPROVED_AWAITING_FINANCE', 'EXECUTION_IN_PROGRESS', 'IN_PROGRESS'].indexOf(r.status) !== -1;
      var qOk = !finQ ||
        String(r.request_code || '').toLowerCase().indexOf(finQ) !== -1 ||
        String(r.member_name || '').toLowerCase().indexOf(finQ) !== -1;
      return stOk && qOk;
    });
    var finMeta = document.getElementById('finQueueCountMeta');
    if (finMeta) finMeta.textContent = queue.length + ' ready';
    tbody.innerHTML = queue.map(function (r) {
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(r.request_code || ('REQ-' + r.id)) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.member_name) + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.account_number || r.member_phone || '') + '</div></td>' +
          '<td>' + site.escapeHtml(r.service_code) + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.transaction_type) + '</div></td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.proposed_channel + ' · ' + r.proposed_beneficiary) + '</td>' +
          '<td>' + statusTagHtml(r.status) + '</td>' +
          '<td><button type="button" class="btn btn-primary btn-sm fin-select-btn" data-id="' + site.escapeHtml(r.id) + '">Verify &amp; Execute</button></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="7">No approved transactions awaiting Finance execution.</td></tr>';

    tbody.querySelectorAll('.fin-select-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var req = (state.transactionRequests || []).find(function (x) { return String(x.id) === String(btn.getAttribute('data-id')); });
        if (!req) return;
        var panel = document.getElementById('finExecutePanel');
        panel._activeReq = req;
        var idem = 'idem-' + req.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
        document.getElementById('finExecRequestId').value = req.id;
        document.getElementById('finIdempotencyKey').value = idem;
        document.getElementById('finExecTitle').textContent = 'Execute ' + (req.request_code || ('#' + req.id));
        document.getElementById('finActualChannel').value = req.proposed_channel || 'CASH';
        document.getElementById('finProviderInput').value = req.proposed_channel === 'CASH' ? 'Kampala Cash Desk' : (req.proposed_channel === 'MOMO' ? 'MTN MoMo' : 'Bank Transfer');
        document.getElementById('finProviderTxId').value = '';
        document.getElementById('finEvidenceKey').value = req.intake_reference || '';
        document.getElementById('finActualAmount').value = req.amount;
        document.getElementById('finActualBeneficiary').value = req.proposed_beneficiary || '';
        document.getElementById('finExecNotes').value = '';
        document.getElementById('finCheckExpectedAmt').textContent = site.formatUGX(req.amount);
        document.getElementById('finCheckExpectedBen').textContent = req.proposed_beneficiary || '--';
        document.getElementById('finCheckIdem').textContent = idem;

        var ovWrap = document.getElementById('finOverrideWrap');
        if (ovWrap) {
          var isAdmin = state.staffUser && isMdAdmin(state.staffUser.role);
          var selfRel = state.staffUser && (String(req.maker_id) === String(state.staffUser.id) || String(req.approver_id) === String(state.staffUser.id));
          ovWrap.style.display = (isAdmin && selfRel) ? 'block' : 'none';
        }

        updateFinanceChecklist(req);
        panel.style.display = 'block';
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  function runFinanceAction(action) {
    var reqId = Number(document.getElementById('finExecRequestId').value);
    if (!reqId) return;
    var payload = {
      request_id: reqId,
      action: action,
      idempotency_key: document.getElementById('finIdempotencyKey').value,
      actual_channel: document.getElementById('finActualChannel').value,
      provider: document.getElementById('finProviderInput').value.trim(),
      provider_tx_id: document.getElementById('finProviderTxId').value.trim(),
      actual_amount: Math.round(Number(document.getElementById('finActualAmount').value || 0)),
      actual_beneficiary: document.getElementById('finActualBeneficiary').value.trim(),
      evidence_key: document.getElementById('finEvidenceKey').value.trim(),
      notes: document.getElementById('finExecNotes').value.trim(),
      failure_reason: document.getElementById('finExecNotes').value.trim(),
      include_whatsapp: !!(document.getElementById('finIncludeWhatsapp') && document.getElementById('finIncludeWhatsapp').checked),
      override_reason: (document.getElementById('finOverrideReason') && document.getElementById('finOverrideReason').value.trim()) || ''
    };

    apiFetch('/api/staff/finance-executions', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        if (action === 'confirm' && res && res.receipt) {
          document.getElementById('finExecutePanel').style.display = 'none';
          showToast('Posted & Receipt ' + res.receipt.receipt_number + ' issued!', false);
          openReceiptModal(res.receipt.receipt_number, res);
          loadOverview();
          return;
        }
        if (action === 'fail') {
          document.getElementById('finExecutePanel').style.display = 'none';
          showToast('Marked EXECUTION_FAILED. Zero ledger entry or receipt created.', false);
          loadOverview();
          return;
        }
        showToast('Marked EXECUTION_IN_PROGRESS.', false);
        loadOverview();
      })
      .catch(function (err) {
        showToast(err.message, true);
        if (err.status === 409) {
          document.getElementById('finExecutePanel').style.display = 'none';
          loadOverview();
        }
      });
  }

  function formatClock12Hr(isoStr) {
    if (!isoStr) return 'Now';
    var raw = String(isoStr).replace(' ', 'T');
    var d = new Date(raw);
    if (isNaN(d.getTime())) {
      var m = String(isoStr).match(/(\d{1,2}):(\d{2})/);
      if (!m) return String(isoStr).slice(11, 16) || 'Now';
      var hh = Number(m[1]);
      var ap = hh >= 12 ? 'PM' : 'AM';
      hh = hh % 12 || 12;
      return hh + ':' + m[2] + ' ' + ap;
    }
    var h = d.getHours();
    var min = String(d.getMinutes()).padStart(2, '0');
    var ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + min + ' ' + ampm;
  }

  function normalizeReceiptNo(val) {
    var s = String(val || '--').trim();
    return s.replace(/^SIG-(?=0)/i, '') || '--';
  }

  function normalizeReceiptStatus(val) {
    var s = String(val || 'Success').trim().toUpperCase();
    if (!s || s === 'EXECUTED_POSTED' || s === 'ISSUED' || s === 'SUCCESS' || s === 'COMPLETED') return 'Success';
    if (s === 'EXECUTION_FAILED' || s === 'FAILED' || s === 'REJECTED') return 'Failed';
    return String(val);
  }

  function classifyReceiptServiceCheck(rec) {
    var code = String((rec && (rec.service_code || '')) || '').toLowerCase();
    var srv = String((rec && (rec.service_name || '')) || '').toLowerCase();
    var typ = String((rec && (rec.transaction_type || '')) || '').toLowerCase();
    if (typ.indexOf('withdraw') !== -1 || srv.indexOf('withdraw') !== -1) return 'savings_withdrawal';
    if (srv.indexOf('partner') !== -1 || typ.indexOf('partner') !== -1) return 'business_partnership';
    if (srv.indexOf('consult') !== -1 || srv.indexOf('advisory') !== -1 || typ.indexOf('consult') !== -1) return 'business_consultation';
    if (srv.indexOf('invest') !== -1 || code.indexOf('0201') !== -1 || typ.indexOf('invest') !== -1) return 'investment_deposit';
    if (srv.indexOf('loan') !== -1 || code.indexOf('0203') !== -1 || typ.indexOf('loan') !== -1) return 'loan_repayment';
    if (srv.indexOf('cycle') !== -1 || code.indexOf('0204') !== -1 || typ.indexOf('cycle') !== -1) return 'cycle_contributions';
    if (srv.indexOf('saving') !== -1 || code.indexOf('0202') !== -1 || typ === 'deposit') return 'saving_deposit';
    return 'others';
  }

  function classifyReceiptPaymentMethod(rec, execution) {
    var ch = String((rec && rec.channel) || (execution && execution.actual_channel) || '').toLowerCase();
    if (ch.indexOf('cash') !== -1) return 'cash';
    if (ch.indexOf('bank') !== -1) return 'bank';
    return 'momo';
  }

  function renderReceiptHtml(receipt, execution, ledger, notification) {
    var rec = receipt || {};
    var srvKey = classifyReceiptServiceCheck(rec);
    var payKey = classifyReceiptPaymentMethod(rec, execution);
    var dateOnly = String(rec.issued_at || '').replace('T', ' ').slice(0, 10) || '--';
    var balBeforeVal = rec.balance_before !== undefined && rec.balance_before !== null && rec.balance_before !== ''
      ? rec.balance_before
      : (ledger && ledger.balance_before !== undefined && ledger.balance_before !== null ? ledger.balance_before : null);
    var balAfterVal = rec.balance_after !== undefined && rec.balance_after !== null && rec.balance_after !== ''
      ? rec.balance_after
      : (ledger && ledger.balance_after !== undefined && ledger.balance_after !== null ? ledger.balance_after : null);
    var balBeforeText = balBeforeVal !== null ? Number(balBeforeVal).toLocaleString('en-US') : '--';
    var balAfterText = balAfterVal !== null ? Number(balAfterVal).toLocaleString('en-US') : '--';
    var amtFmt = Number(rec.amount || 0).toLocaleString('en-US');
    var receiptNoClean = normalizeReceiptNo(rec.receipt_number);
    var statusLabel = normalizeReceiptStatus(rec.status);
    var refVal = rec.payment_reference || (execution && execution.provider_tx_id) || rec.member_phone || '--';
    var txIdVal = rec.provider_tx_id || (execution && execution.provider_tx_id) || rec.payment_reference || receiptNoClean || '--';
    var checkBox = function (checked, label) {
      return '<span class="receipt-check-item"><span class="receipt-chk-box' + (checked ? ' checked' : '') + '">' + (checked ? '&#10003;' : '') + '</span><span>' + label + '</span></span>';
    };
    var notifNote = '';
    if (notification) {
      notifNote = '<div style="margin-top:10px;font-size:0.78rem;color:#475569;"><strong>Notification Dispatch:</strong> ' +
        site.escapeHtml((notification.channel || 'SMS') + ' — ' + (notification.status || 'LOGGED')) + '</div>';
    }
    return (
      '<div class="official-receipt-sheet">' +
        '<div class="receipt-top-brand">' +
          '<div class="receipt-brand-left">' +
            '<img src="' + site.escapeHtml(site.assetUrl(DEFAULT_LOGO_URL)) + '" alt="SHIMOGY Investment Group Ltd" />' +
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
          '<div class="receipt-line-pair"><strong>RECEIPT NO.:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(receiptNoClean) + '</span></div>' +
          '<div class="receipt-line-pair"><strong>DATE:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(dateOnly) + '</span></div>' +
        '</div>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>NAME:</strong><span class="receipt-line-fill">' + site.escapeHtml(rec.member_name || '--') + '</span></div></div>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>ACCOUNT NO.:</strong><span class="receipt-line-fill font-mono-num">' + site.escapeHtml(rec.account_number || '--') + '</span></div></div>' +
        '<div class="receipt-line-row"><div class="receipt-line-pair"><strong>CONTACTS:</strong><span class="receipt-line-fill">' + site.escapeHtml(rec.member_phone || '--') + '</span></div></div>' +
        '<div style="font-size:0.78rem;font-weight:800;margin-top:6px;">SERVICE TYPE:</div>' +
        '<div class="receipt-check-list">' +
          checkBox(srvKey === 'saving_deposit', 'Saving Deposit') +
          checkBox(srvKey === 'savings_withdrawal', 'Savings Withdrawal') +
          checkBox(srvKey === 'loan_repayment', 'Loan Repayment') +
          checkBox(srvKey === 'investment_deposit', 'Investment Deposit') +
          checkBox(srvKey === 'cycle_contributions', 'Cycle Contributions') +
          checkBox(srvKey === 'business_partnership', 'Business Partnership') +
          checkBox(srvKey === 'business_consultation', 'Business Consultation') +
          checkBox(srvKey === 'others', 'Others') +
        '</div>' +
        '<table class="receipt-items-table">' +
          '<thead><tr><th>DATE</th><th>SERVICE</th><th>ACCOUNT NO.</th><th>AMOUNT (UGX)</th><th>BALANCE (UGX)</th><th>PAID BY</th></tr></thead>' +
          '<tbody>' +
            '<tr>' +
              '<td class="font-mono-num">' + site.escapeHtml(dateOnly) + '</td>' +
              '<td>' + site.escapeHtml(rec.service_name || rec.service_code || '--') + '</td>' +
              '<td class="font-mono-num">' + site.escapeHtml(rec.account_number || '--') + '</td>' +
              '<td class="font-mono-num"><strong>' + site.escapeHtml(amtFmt) + '</strong></td>' +
              '<td class="font-mono-num" style="font-size:0.76rem;line-height:1.35;"><div><span style="color:#64748b;">Before:</span> ' + site.escapeHtml(balBeforeText) + '</div><div><strong>After:</strong> ' + site.escapeHtml(balAfterText) + '</div></td>' +
              '<td>' + site.escapeHtml(rec.member_name || '--') + '</td>' +
            '</tr>' +
            '<tr class="receipt-total-row">' +
              '<td class="total-label-cell">TOTAL</td>' +
              '<td colspan="2"></td>' +
              '<td class="font-mono-num">' + site.escapeHtml(amtFmt) + ' UGX</td>' +
              '<td class="font-mono-num">' + site.escapeHtml(balAfterText) + '</td>' +
              '<td>' + site.escapeHtml(statusLabel) + '</td>' +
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
          '<span><strong>ISSUED &amp; VERIFIED BY:</strong> ' + site.escapeHtml(rec.issued_by_name || '--') + '</span>' +
          '<span><strong>APPROVED BY:</strong> ' + site.escapeHtml(rec.approved_by_name || 'Auto/Manager') + '</span>' +
        '</div>' +
        notifNote +
      '</div>'
    );
  }

  function loadLogoDataUrlForPdf(cb) {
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
      img.src = site.assetUrl(DEFAULT_LOGO_URL);
      setTimeout(function () { finish(''); }, 1200);
    } catch (_err) { finish(''); }
  }

  function generateOfficialReceiptPdf(payload) {
    var rec = (payload && payload.receipt) || {};
    var execution = (payload && payload.execution) || null;
    var ledger = (payload && payload.ledger) || null;
    var jspdfNs = window.jspdf;
    if (!jspdfNs || typeof jspdfNs.jsPDF !== 'function') {
      showToast('PDF library still loading — please wait a second and retry.', true);
      return;
    }
    loadLogoDataUrlForPdf(function (logoDataUrl) {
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

      var dateOnly = String(rec.issued_at || '').replace('T', ' ').slice(0, 10) || '--';
      var balBeforeVal = rec.balance_before !== undefined && rec.balance_before !== null && rec.balance_before !== ''
        ? rec.balance_before
        : (ledger && ledger.balance_before !== undefined && ledger.balance_before !== null ? ledger.balance_before : null);
      var balAfterVal = rec.balance_after !== undefined && rec.balance_after !== null && rec.balance_after !== ''
        ? rec.balance_after
        : (ledger && ledger.balance_after !== undefined && ledger.balance_after !== null ? ledger.balance_after : null);
      var balBeforeText = balBeforeVal !== null ? Number(balBeforeVal).toLocaleString('en-US') : '--';
      var balAfterText = balAfterVal !== null ? Number(balAfterVal).toLocaleString('en-US') : '--';
      var amtFmt = Number(rec.amount || 0).toLocaleString('en-US');
      var receiptNoClean = normalizeReceiptNo(rec.receipt_number);
      var statusLabel = normalizeReceiptStatus(rec.status);
      var refVal = rec.payment_reference || (execution && execution.provider_tx_id) || rec.member_phone || '--';
      var txIdVal = rec.provider_tx_id || (execution && execution.provider_tx_id) || rec.payment_reference || receiptNoClean || '--';

      drawLineField('RECEIPT NO.:', receiptNoClean, x, 208, 315);
      drawLineField('DATE:', dateOnly, x + 335, 208, 172);
      drawLineField('NAME:', rec.member_name || '--', x, 234, w);
      drawLineField('ACCOUNT NO.:', rec.account_number || '--', x, 260, w);
      drawLineField('CONTACTS:', rec.member_phone || '--', x, 286, w);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text('SERVICE TYPE:', x, 314);
      var srvKey = classifyReceiptServiceCheck(rec);
      var srvOpts = [
        { key: 'saving_deposit', label: 'Saving Deposit' },
        { key: 'savings_withdrawal', label: 'Savings Withdrawal' },
        { key: 'loan_repayment', label: 'Loan Repayment' },
        { key: 'investment_deposit', label: 'Investment Deposit' },
        { key: 'cycle_contributions', label: 'Cycle Contributions' },
        { key: 'business_partnership', label: 'Business Partnership' },
        { key: 'business_consultation', label: 'Business Consultation' },
        { key: 'others', label: 'Others' }
      ];
      srvOpts.forEach(function (opt, idx) {
        var col = idx < 4 ? 0 : 1;
        var row = idx % 4;
        var ox = x + 6 + col * 210;
        var oy = 332 + row * 16;
        var checked = opt.key === srvKey;
        doc.setDrawColor(navy[0], navy[1], navy[2]);
        doc.rect(ox, oy - 8, 9, 9);
        if (checked) {
          doc.setFillColor(red[0], red[1], red[2]);
          doc.rect(ox + 2, oy - 6, 5, 5, 'F');
        }
        doc.setFont('helvetica', checked ? 'bold' : 'normal');
        doc.setFontSize(9.5);
        doc.text(opt.label, ox + 16, oy);
      });

      var ty = 414;
      var cols = [62, 95, 96, 78, 100, 76];
      var hdrs = ['DATE', 'SERVICE', 'ACCOUNT NO.', 'AMOUNT', 'BALANCE (UGX)', 'PAID BY'];
      doc.setFillColor(navy[0], navy[1], navy[2]);
      doc.rect(x, ty, w, 24, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      var cx = x;
      hdrs.forEach(function (h, i) {
        doc.text(h, cx + 5, ty + 15);
        cx += cols[i];
      });

      var rowY = ty + 24;
      var rowH = 30;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      for (var r = 0; r < 3; r++) {
        doc.setDrawColor(148, 163, 184);
        var rx = x;
        cols.forEach(function (cw) {
          doc.rect(rx, rowY, cw, rowH);
          rx += cw;
        });
        if (r === 0) {
          doc.text(dateOnly, x + 5, rowY + 18);
          doc.text(String(rec.service_name || rec.service_code || '--').slice(0, 18), x + cols[0] + 5, rowY + 18);
          doc.text(String(rec.account_number || '--').slice(0, 19), x + cols[0] + cols[1] + 5, rowY + 18);
          doc.setFont('helvetica', 'bold');
          doc.text(amtFmt, x + cols[0] + cols[1] + cols[2] + 5, rowY + 18);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.2);
          doc.text('Before: ' + balBeforeText, x + cols[0] + cols[1] + cols[2] + cols[3] + 5, rowY + 12);
          doc.setFont('helvetica', 'bold');
          doc.text('After: ' + balAfterText, x + cols[0] + cols[1] + cols[2] + cols[3] + 5, rowY + 23);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.text(String(rec.member_name || '--').slice(0, 14), x + cols[0] + cols[1] + cols[2] + cols[3] + cols[4] + 5, rowY + 18);
        }
        rowY += rowH;
      }

      var totH = 24;
      doc.setFillColor(navy[0], navy[1], navy[2]);
      doc.rect(x, rowY, cols[0], totH, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.text('TOTAL', x + 14, rowY + 15);
      doc.setTextColor(15, 23, 42);
      doc.setDrawColor(148, 163, 184);
      var tx2 = x + cols[0];
      for (var j = 1; j < cols.length; j++) {
        doc.rect(tx2, rowY, cols[j], totH);
        tx2 += cols[j];
      }
      doc.text(amtFmt + ' UGX', x + cols[0] + cols[1] + cols[2] + 5, rowY + 15);
      doc.text(balAfterText, x + cols[0] + cols[1] + cols[2] + cols[3] + 5, rowY + 15);
      doc.text(statusLabel, x + cols[0] + cols[1] + cols[2] + cols[3] + cols[4] + 5, rowY + 15);

      var fy2 = rowY + 52;
      drawLineField('REFERENCE NO.:', refVal, x, fy2, w);
      drawLineField('TRANSACTION ID:', txIdVal, x, fy2 + 26, w);

      var payKey = classifyReceiptPaymentMethod(rec, execution);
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
      doc.text('Verified & Posted By: ' + String(rec.issued_by_name || '--'), x, fy2 + 92);
      doc.text('Approved By: ' + String(rec.approved_by_name || 'Auto/Manager'), x + 280, fy2 + 92);
      doc.text('Saved as PDF — SHIMOGY Investment Group Ltd Digital Receipt', 297.5, 768, { align: 'center' });

      doc.save((receiptNoClean !== '--' ? receiptNoClean : 'SHIMOGY-Receipt') + '.pdf');
    });
  }

  function openReceiptModal(receiptNumber, preloaded) {
    var modal = document.getElementById('receiptModal');
    var bodyEl = document.getElementById('receiptModalBody');
    if (!modal || !bodyEl) return;

    var renderAndShow = function (payload) {
      activeReceiptPayload = payload;
      bodyEl.innerHTML = renderReceiptHtml(payload.receipt || {}, payload.execution, payload.ledger, payload.notificationDelivery);
      site.openModal(modal);
    };

    if (preloaded && preloaded.receipt) {
      renderAndShow(preloaded);
      return;
    }

    bodyEl.innerHTML = '<p style="color:var(--text-muted);">Loading official receipt ' + site.escapeHtml(receiptNumber) + '...</p>';
    site.openModal(modal);
    apiFetch('/api/staff/receipts/' + encodeURIComponent(receiptNumber))
      .then(renderAndShow)
      .catch(function (err) {
        bodyEl.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml(err.message || 'Receipt not found.') + '</div>';
      });
  }

  function renderLedgerAndReceipts() {
    var recBadge = document.getElementById('ledReceiptsCount');
    if (recBadge) recBadge.textContent = String((state.receipts || []).length);
    var recQ = ((document.getElementById('receiptLookupInput') || {}).value || '').trim().toLowerCase();
    var recRows = (state.receipts || []).filter(function (r) {
      return !recQ ||
        String(r.receipt_number || '').toLowerCase().indexOf(recQ) !== -1 ||
        String(r.member_name || '').toLowerCase().indexOf(recQ) !== -1 ||
        String(r.account_number || '').toLowerCase().indexOf(recQ) !== -1;
    });
    var recBody = document.getElementById('v2ReceiptsTableBody');
    if (recBody) {
      recBody.innerHTML = recRows.map(function (r) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(r.receipt_number) + '</strong></td>' +
            '<td>' + site.escapeHtml(r.member_name || '') + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.account_number || r.member_phone || '') + '</div></td>' +
            '<td>' + site.escapeHtml(r.service_name || '') + '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.transaction_type || '') + '</div></td>' +
            '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount) + '</strong></td>' +
            '<td>' + site.escapeHtml((r.channel || '') + ' · ' + (r.payment_reference || '--')) + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(r.issued_at || '').slice(0, 16).replace('T', ' ')) + '</td>' +
            '<td><button type="button" class="btn btn-outline btn-sm v2-open-receipt-btn" data-receipt="' + site.escapeHtml(r.receipt_number) + '">View / Save PDF</button></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No official receipts issued yet.</td></tr>';

      recBody.querySelectorAll('.v2-open-receipt-btn').forEach(function (btn) {
        btn.addEventListener('click', function () { openReceiptModal(btn.getAttribute('data-receipt')); });
      });
    }

    var ledBadge = document.getElementById('ledEntriesCount');
    if (ledBadge) ledBadge.textContent = String((state.ledgerEntries || []).length);
    var ledQ = ((document.getElementById('ledgerSearchInput') || {}).value || '').trim().toLowerCase();
    var ledRows = (state.ledgerEntries || []).filter(function (l) {
      return !ledQ ||
        String(l.entry_code || '').toLowerCase().indexOf(ledQ) !== -1 ||
        String(l.account_number || '').toLowerCase().indexOf(ledQ) !== -1 ||
        String(l.receipt_number || '').toLowerCase().indexOf(ledQ) !== -1 ||
        String(l.service_code || '').toLowerCase().indexOf(ledQ) !== -1;
    });
    var ledMeta = document.getElementById('ledgerCountMeta');
    if (ledMeta) ledMeta.textContent = ledRows.length + ' entries';

    var ledBody = document.getElementById('v2LedgerTableBody');
    if (ledBody) {
      ledBody.innerHTML = ledRows.map(function (l) {
        var isCredit = String(l.direction).toUpperCase() === 'CREDIT';
        return (
          '<tr>' +
            '<td class="font-mono-num">' + site.escapeHtml(l.entry_code || ('LED-' + l.id)) + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(l.account_number || ('MEM-' + l.member_id)) + '</td>' +
            '<td>' + site.escapeHtml(l.transaction_type) + '</td>' +
            '<td>' + site.escapeHtml(l.service_code) + '</td>' +
            '<td class="tabular-nums">' + (isCredit ? site.formatUGX(l.amount) : '--') + '</td>' +
            '<td class="tabular-nums">' + (!isCredit ? site.formatUGX(l.amount) : '--') + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(l.receipt_number || '--') + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(l.posted_at || '').slice(0, 16).replace('T', ' ')) + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="8">No ledger entries posted yet.</td></tr>';
    }

    var revSel = document.getElementById('revRequestSelect');
    if (revSel) {
      var postedReqs = (state.transactionRequests || []).filter(function (r) { return r.status === 'EXECUTED_POSTED'; });
      revSel.innerHTML = postedReqs.map(function (r) {
        return '<option value="' + site.escapeHtml(r.id) + '">' + site.escapeHtml((r.request_code || r.id) + ' — ' + r.member_name + ' (' + site.formatUGX(r.amount) + ')') + '</option>';
      }).join('') || '<option value="">No executed requests available to reverse</option>';
    }

    var revBody = document.getElementById('v2ReversalsTableBody');
    if (revBody) {
      revBody.innerHTML = (state.reversals || []).map(function (rv) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(rv.reversal_code) + '</strong></td>' +
            '<td class="font-mono-num">#' + site.escapeHtml(rv.original_request_id) + '</td>' +
            '<td class="font-mono-num">#' + site.escapeHtml(rv.original_ledger_entry_id) + '</td>' +
            '<td class="font-mono-num">#' + site.escapeHtml(rv.counter_ledger_entry_id) + '</td>' +
            '<td>' + site.escapeHtml(rv.reason) + '</td>' +
            '<td>' + site.escapeHtml(rv.approved_by_name || rv.requested_by_name || rv.reversed_by_name || '--') + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(rv.created_at || '').slice(0, 10)) + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No ledger reversals recorded.</td></tr>';
    }
  }

  function renderAdvisoryPipeline() {
    var tbody = document.getElementById('v2EnquiriesTableBody');
    var assignSel = document.getElementById('enqEditAssigned');
    if (assignSel) {
      var assignableStaff = (state.staffUsers && state.staffUsers.length)
        ? state.staffUsers
        : (state.staffUser && state.staffUser.id ? [state.staffUser] : []);
      assignSel.innerHTML = '<option value="">-- Unassigned --</option>' + assignableStaff.map(function (u) {
        return '<option value="' + site.escapeHtml(u.id) + '">' + site.escapeHtml(u.name + ' (' + u.role + ')') + '</option>';
      }).join('');
    }
    if (!tbody) return;
    var filterVal = (document.getElementById('enqFilterType') && document.getElementById('enqFilterType').value) || 'all';
    var enqQ = ((document.getElementById('enqSearchInput') || {}).value || '').trim().toLowerCase();
    var list = (state.advisoryEnquiries || []).filter(function (e) {
      var catOk = filterVal === 'all' || e.service_type === filterVal;
      var qOk = !enqQ ||
        String(e.enquiry_code || '').toLowerCase().indexOf(enqQ) !== -1 ||
        String(e.applicant_name || '').toLowerCase().indexOf(enqQ) !== -1 ||
        String(e.summary || '').toLowerCase().indexOf(enqQ) !== -1;
      return catOk && qOk;
    });
    var enqMeta = document.getElementById('enqCountMeta');
    if (enqMeta) enqMeta.textContent = list.length + ' enquiries';

    tbody.innerHTML = list.map(function (e) {
      return (
        '<tr>' +
          '<td class="font-mono-num"><strong>' + site.escapeHtml(e.enquiry_code) + '</strong></td>' +
          '<td>' + site.escapeHtml(e.reporting_category) + '</td>' +
          '<td><strong>' + site.escapeHtml(e.applicant_name) + '</strong><div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml((e.applicant_phone || '') + (e.organization_name ? ' · ' + e.organization_name : '')) + '</div></td>' +
          '<td>' + site.escapeHtml(e.summary || '') + '</td>' +
          '<td>' + site.escapeHtml(e.assigned_staff_name || 'Unassigned') + (e.fee_request_id ? ' · Fee Req #' + site.escapeHtml(e.fee_request_id) : '') + '</td>' +
          '<td>' + statusTagHtml(e.status) + '</td>' +
          '<td><button type="button" class="btn btn-outline btn-sm enq-manage-btn" data-id="' + site.escapeHtml(e.id) + '">Manage</button></td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="7">No consultation or partnership enquiries matching filter.</td></tr>';

    tbody.querySelectorAll('.enq-manage-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var e = (state.advisoryEnquiries || []).find(function (x) { return String(x.id) === String(btn.getAttribute('data-id')); });
        if (!e) return;
        activeEnquiryPhone = e.applicant_phone || '';
        document.getElementById('enqEditId').value = e.id;
        document.getElementById('enqUpdateTitle').textContent = 'Manage Enquiry ' + e.enquiry_code + ' (' + e.reporting_category + ')';
        document.getElementById('enqEditStatus').value = e.status || 'NEW';
        document.getElementById('enqEditAssigned').value = e.assigned_staff_id ? String(e.assigned_staff_id) : '';
        document.getElementById('enqEditFeeReqId').value = e.fee_request_id || '';
        document.getElementById('enqEditNotes').value = e.notes || '';
        document.getElementById('enqUpdatePanel').style.display = 'block';
        document.getElementById('enqUpdatePanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  function renderCommsModule() {
    var role = state.staffUser ? String(state.staffUser.role || '').toLowerCase() : '';
    var campBadge = document.getElementById('commsCampCount');
    if (campBadge) campBadge.textContent = String((state.campaigns || []).length);
    var campBody = document.getElementById('commsCampaignsBody');
    if (campBody) {
      campBody.innerHTML = (state.campaigns || []).map(function (c) {
        var btns = [];
        var campStatus = String(c.status || '').toUpperCase();
        if (campStatus === 'DRAFT' || campStatus === 'PENDING_APPROVAL' || campStatus === 'PENDING_MANAGER_APPROVAL') {
          btns.push('<button type="button" class="btn btn-outline btn-sm camp-test-btn" data-id="' + site.escapeHtml(c.id) + '">Test Send</button>');
          if (role === 'manager' || isMdAdmin(role)) {
            btns.push('<button type="button" class="btn btn-accent btn-sm camp-approve-btn" data-id="' + site.escapeHtml(c.id) + '">Approve</button>');
          }
        }
        if (campStatus === 'APPROVED' && (role === 'manager' || isMdAdmin(role))) {
          btns.push('<button type="button" class="btn btn-primary btn-sm camp-exec-btn" data-id="' + site.escapeHtml(c.id) + '">Execute Bulk Send</button>');
        }
        var campSentNum = Number(c.sent_count !== undefined ? c.sent_count : (campStatus === 'SENT' ? c.recipient_count : 0)) || 0;
        return (
          '<tr>' +
            '<td class="font-mono-num">' + site.escapeHtml(c.campaign_code) + '</td>' +
            '<td><strong>' + site.escapeHtml(c.title) + '</strong></td>' +
            '<td>' + site.escapeHtml(c.channel + ' · ' + c.category) + '</td>' +
            '<td class="tabular-nums">' + Number(c.recipient_count || 0) + ' (Sent: ' + campSentNum + ')</td>' +
            '<td>' + statusTagHtml(c.status) + '</td>' +
            '<td><div class="table-actions">' + (btns.join('') || '--') + '</div></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6">No bulk campaigns created yet.</td></tr>';

      campBody.querySelectorAll('.camp-test-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var testPhone = (document.getElementById('csPhone') && document.getElementById('csPhone').value.trim()) || '0752259416';
          apiFetch('/api/staff/comms/campaigns', {
            method: 'POST',
            body: JSON.stringify({ action: 'test_send', campaign_id: Number(btn.getAttribute('data-id')), test_phone: testPhone })
          }).then(function () { showToast('Test message logged for ' + testPhone + '.', false); loadOverview(); })
            .catch(function (err) { showToast(err.message, true); });
        });
      });

      campBody.querySelectorAll('.camp-approve-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          apiFetch('/api/staff/comms/campaigns', {
            method: 'POST',
            body: JSON.stringify({ action: 'approve', campaign_id: Number(btn.getAttribute('data-id')) })
          }).then(function () { showToast('Campaign approved for bulk dispatch.', false); loadOverview(); })
            .catch(function (err) { showToast(err.message, true); });
        });
      });

      campBody.querySelectorAll('.camp-exec-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          btn.disabled = true;
          apiFetch('/api/staff/comms/campaigns', {
            method: 'POST',
            body: JSON.stringify({ action: 'execute', campaign_id: Number(btn.getAttribute('data-id')) })
          }).then(function (res) {
            var sentNum = Number(res.sent_count !== undefined ? res.sent_count : (res.sent || 0));
            var blockedNum = Number(res.excluded_opt_out !== undefined ? res.excluded_opt_out : (res.blockedOptOut || 0));
            showToast('Bulk campaign executed: ' + sentNum + ' dispatched, ' + blockedNum + ' skipped (opt-out).', false);
            loadOverview();
          }).catch(function (err) { btn.disabled = false; showToast(err.message, true); });
        });
      });
    }

    var tplBody = document.getElementById('commsTemplatesBody');
    if (tplBody) {
      tplBody.innerHTML = (state.templates || []).map(function (t) {
        return '<tr><td class="font-mono-num">' + site.escapeHtml(t.template_code) + '</td><td class="tabular-nums">v' + site.escapeHtml(t.version) + '</td><td>' + site.escapeHtml(t.channel) + '</td><td>' + site.escapeHtml(t.title) + '</td><td>' + site.escapeHtml(t.body) + '</td></tr>';
      }).join('') || '<tr><td colspan="5">No templates created yet.</td></tr>';
    }

    var delBadge = document.getElementById('commsDelCount');
    if (delBadge) delBadge.textContent = String((state.deliveries || []).length);
    var delQ = ((document.getElementById('commsDelSearchInput') || {}).value || '').trim().toLowerCase();
    var delCh = ((document.getElementById('commsDelChannelFilter') || {}).value || 'all').toUpperCase();
    var delRows = (state.deliveries || []).filter(function (d) {
      var chOk = delCh === 'ALL' || String(d.channel || '').toUpperCase() === delCh;
      var msgBody = String(d.message_body || d.body || '');
      var qOk = !delQ ||
        String(d.recipient_phone || '').toLowerCase().indexOf(delQ) !== -1 ||
        String(d.recipient_name || '').toLowerCase().indexOf(delQ) !== -1 ||
        msgBody.toLowerCase().indexOf(delQ) !== -1;
      return chOk && qOk;
    });
    var delMeta = document.getElementById('commsDelCountMeta');
    if (delMeta) delMeta.textContent = delRows.length + ' deliveries';

    var delBody = document.getElementById('commsDeliveriesBody');
    if (delBody) {
      delBody.innerHTML = delRows.slice(0, 80).map(function (d) {
        return (
          '<tr>' +
            '<td class="font-mono-num">#' + site.escapeHtml(d.id) + '</td>' +
            '<td>' + site.escapeHtml(d.channel) + '</td>' +
            '<td>' + site.escapeHtml((d.recipient_name ? d.recipient_name + ' · ' : '') + d.recipient_phone) + '</td>' +
            '<td>' + site.escapeHtml(d.category) + '</td>' +
            '<td>' + site.escapeHtml(d.message_body || d.body || '') + '</td>' +
            '<td>' + statusTagHtml(d.delivery_status || d.status) + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(d.created_at || '').slice(0, 16).replace('T', ' ')) + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">No notification deliveries logged yet.</td></tr>';
    }
  }

  function renderGovernance() {
    var bEl = document.getElementById('govBackupStatusText');
    if (bEl && state.backupStatus) {
      bEl.textContent = 'Backup Status: ' + (state.backupStatus.status || 'VERIFIED') + ' · Last Verified: ' + String(state.backupStatus.last_verified_at || '--').slice(0, 19).replace('T', ' ');
    }

    var limSimpleEl = document.getElementById('govSimpleTxLimitInput');
    if (limSimpleEl && state.opsLimits) limSimpleEl.value = String(Number(state.opsLimits.finance_simple_tx_limit || 1000000));
    var limExpEl = document.getElementById('govManagerExpenseLimitInput');
    if (limExpEl && state.opsLimits) limExpEl.value = String(Number(state.opsLimits.manager_expense_limit || 1000000));

    var suBody = document.getElementById('govStaffUsersBody');
    if (suBody) {
      var staffList = state.staffUsers || [];
      suBody.innerHTML = staffList.map(function (u) {
        var nextState = !u.is_active;
        var isSelf = String(u.email || '').toLowerCase() === String(state.currentAdminEmail || '').toLowerCase();
        return (
          '<tr>' +
            '<td class="font-mono-num">' + site.escapeHtml(u.staff_code || '--') + '</td>' +
            '<td><strong>' + site.escapeHtml(u.name) + '</strong>' + (isSelf ? ' <span class="status-badge status-active">You</span>' : '') + '</td>' +
            '<td>' + site.escapeHtml(u.email) + '</td>' +
            '<td><span class="role-tag role-' + site.escapeHtml(String(u.role).toLowerCase()) + '">' + site.escapeHtml(u.role) + '</span>' + (u.service_team ? '<div style="font-size:0.74rem;color:var(--text-muted);margin-top:3px;">' + site.escapeHtml(formatTeamLabel(u.service_team)) + '</div>' : '') + '</td>' +
            '<td class="tabular-nums">' + (Number(u.approval_limit || 0) > 0 ? site.formatUGX(u.approval_limit) : 'Unlimited') + '</td>' +
            '<td>' + statusTagHtml(u.is_active ? 'ACTIVE' : 'DISABLED') + '</td>' +
            '<td><div class="table-actions">' +
              '<button type="button" class="btn btn-outline btn-sm gov-edit-user-btn" data-id="' + site.escapeHtml(u.id) + '">Edit</button>' +
              '<button type="button" class="btn btn-outline btn-sm gov-reset-user-btn" data-id="' + site.escapeHtml(u.id) + '">Reset Pass</button>' +
              '<button type="button" class="btn btn-outline btn-sm gov-toggle-user-btn" data-id="' + site.escapeHtml(u.id) + '" data-active="' + (nextState ? '1' : '0') + '">' + (u.is_active ? 'Disable' : 'Enable') + '</button>' +
              (isSelf ? '' : '<button type="button" class="btn btn-danger btn-sm gov-del-user-btn" data-id="' + site.escapeHtml(u.id) + '">Delete</button>') +
            '</div></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7">Staff list restricted to Admin role.</td></tr>';

      var staffById = {};
      staffList.forEach(function (u) { staffById[String(u.id)] = u; });

      suBody.querySelectorAll('.gov-edit-user-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var target = staffById[String(btn.getAttribute('data-id'))];
          if (target) openStaffEditModal(target);
        });
      });

      suBody.querySelectorAll('.gov-reset-user-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var target = staffById[String(btn.getAttribute('data-id'))];
          if (target) openTargetResetModal('admin', target);
        });
      });

      suBody.querySelectorAll('.gov-toggle-user-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          apiFetch('/api/staff/users/' + encodeURIComponent(btn.getAttribute('data-id')), {
            method: 'PUT',
            body: JSON.stringify({ is_active: btn.getAttribute('data-active') === '1' })
          }).then(function () { showToast('Staff account status updated.', false); loadOverview(); loadAuthorizedAdmins(); })
            .catch(function (err) { showToast(err.message, true); });
        });
      });

      suBody.querySelectorAll('.gov-del-user-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (!btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.textContent = 'Confirm?'; return; }
          var delId = String(btn.getAttribute('data-id') || '');
          btn.disabled = true;
          btn.textContent = 'Removing...';
          apiFetch('/api/staff/users/' + encodeURIComponent(delId), { method: 'DELETE' })
            .then(function () {
              state.staffUsers = (state.staffUsers || []).filter(function (u) { return String(u.id) !== delId; });
              renderGovernance();
              showToast('Staff / admin account permanently deleted.', false);
              loadOverview();
              loadAuthorizedAdmins();
            })
            .catch(function (err) {
              btn.disabled = false;
              delete btn.dataset.confirmed;
              btn.textContent = 'Delete';
              showToast(err.message, true);
            });
        });
      });
    }

    var srvBody = document.getElementById('govServicesBody');
    if (srvBody) {
      srvBody.innerHTML = (state.servicesCatalogue || []).map(function (s) {
        return (
          '<tr>' +
            '<td class="font-mono-num">' + site.escapeHtml(s.code) + '</td>' +
            '<td><strong>' + site.escapeHtml(s.name) + '</strong></td>' +
            '<td>' + site.escapeHtml(s.reporting_category) + '</td>' +
            '<td>' + ((s.changes_balance || s.has_balance_impact) ? 'Finance Execution Only' : 'Zero Balance Impact') + '</td>' +
            '<td>' + statusTagHtml(s.is_active ? 'ACTIVE' : 'INACTIVE') + '</td>' +
            '<td><button type="button" class="btn btn-outline btn-sm gov-toggle-srv-btn" data-code="' + site.escapeHtml(s.code) + '" data-active="' + (s.is_active ? '0' : '1') + '">' + (s.is_active ? 'Deactivate' : 'Activate') + '</button></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6">No service entries.</td></tr>';

      srvBody.querySelectorAll('.gov-toggle-srv-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          apiFetch('/api/staff/services/' + encodeURIComponent(btn.getAttribute('data-code')), {
            method: 'PUT',
            body: JSON.stringify({ is_active: btn.getAttribute('data-active') === '1' })
          }).then(function () { showToast('Service catalogue status updated.', false); loadOverview(); })
            .catch(function (err) { showToast(err.message, true); });
        });
      });
    }

    var rtBody = document.getElementById('govRoutingBody');
    if (rtBody) {
      rtBody.innerHTML = (state.routingRules || []).map(function (r) {
        return (
          '<tr>' +
            '<td class="font-mono-num"><strong>' + site.escapeHtml(r.transaction_type) + '</strong></td>' +
            '<td>' + (r.requires_manager_approval ? 'Required' : 'Bypass') + '</td>' +
            '<td>' + (r.requires_finance_execution ? 'Required' : 'Bypass') + '</td>' +
            '<td>' + (r.allow_teller_intake_ref ? 'Allowed' : 'Disabled') + '</td>' +
            '<td><button type="button" class="btn btn-outline btn-sm gov-toggle-intake-btn" data-type="' + site.escapeHtml(r.transaction_type) + '" data-intake="' + (r.allow_teller_intake_ref ? '0' : '1') + '" data-mgr="' + (r.requires_manager_approval ? '1' : '0') + '" data-fin="' + (r.requires_finance_execution ? '1' : '0') + '">Toggle Intake Ref</button></td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="5">No routing rules loaded.</td></tr>';

      rtBody.querySelectorAll('.gov-toggle-intake-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          apiFetch('/api/staff/routing/' + encodeURIComponent(btn.getAttribute('data-type')), {
            method: 'PUT',
            body: JSON.stringify({
              requires_manager_approval: btn.getAttribute('data-mgr') === '1',
              requires_finance_execution: btn.getAttribute('data-fin') === '1',
              allow_teller_intake_ref: btn.getAttribute('data-intake') === '1'
            })
          }).then(function () { showToast('Routing rule updated.', false); loadOverview(); })
            .catch(function (err) { showToast(err.message, true); });
        });
      });
    }

    var audQ = ((document.getElementById('govAuditSearchInput') || {}).value || '').trim().toLowerCase();
    var audRows = (state.auditEvents || []).filter(function (ev) {
      var evActor = String(ev.actor_name || ev.actor_email || '');
      var evAct = String(ev.action || ev.action_type || '');
      var evEnt = String(ev.entity_type || '');
      var evReason = String(ev.reason || ev.summary || ev.event_code || '');
      return !audQ ||
        evActor.toLowerCase().indexOf(audQ) !== -1 ||
        evAct.toLowerCase().indexOf(audQ) !== -1 ||
        evEnt.toLowerCase().indexOf(audQ) !== -1 ||
        evReason.toLowerCase().indexOf(audQ) !== -1;
    });
    var audMeta = document.getElementById('govAuditCountMeta');
    if (audMeta) audMeta.textContent = audRows.length + ' events';

    var audBody = document.getElementById('govAuditEventsBody');
    if (audBody) {
      audBody.innerHTML = audRows.slice(0, 100).map(function (ev) {
        var evActor = ev.actor_name || ev.actor_email || '--';
        var evAct = ev.action || ev.action_type || '--';
        var evReason = ev.reason || ev.summary || ev.event_code || '';
        return (
          '<tr>' +
            '<td class="font-mono-num">' + site.escapeHtml(String(ev.created_at || '').slice(0, 19).replace('T', ' ')) + '</td>' +
            '<td>' + site.escapeHtml(evActor) + '</td>' +
            '<td>' + site.escapeHtml(ev.actor_role || '--') + '</td>' +
            '<td class="font-mono-num">' + site.escapeHtml(evAct) + '</td>' +
            '<td>' + site.escapeHtml((ev.entity_type || '') + ' #' + (ev.entity_id || '')) + '</td>' +
            '<td>' + site.escapeHtml(evReason) + '</td>' +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6">Audit trail visible to authorized staff roles.</td></tr>';
    }
  }

  function renderBoardRoom() {
    var listEl = document.getElementById('boardRoomThreadsList');
    if (!listEl) return;
    var deptFilterEl = document.getElementById('brFilterDept');
    var myRole = state.staffUser ? normalizeRole(state.staffUser.role) : 'operations';
    var adminView = isMdAdmin(state.staffUser && state.staffUser.role);
    if (deptFilterEl) {
      Array.prototype.forEach.call(deptFilterEl.options || [], function (opt) {
        var val = String(opt.value || '').toLowerCase();
        var allowedOpt = adminView || val === 'all' || val === myRole;
        opt.disabled = !allowedOpt;
        opt.hidden = !allowedOpt;
      });
      var curDeptVal = String(deptFilterEl.value || 'all').toLowerCase();
      if (!adminView && curDeptVal !== 'all' && curDeptVal !== myRole) {
        deptFilterEl.value = 'all';
      }
    }
    var q = ((document.getElementById('brSearchInput') || {}).value || '').trim().toLowerCase();
    var deptFilter = ((deptFilterEl || {}).value || 'all').toLowerCase();
    var stFilter = ((document.getElementById('brFilterStatus') || {}).value || 'all').toUpperCase();

    var allMsgs = state.boardRoomMessages || [];
    var repliesByParent = {};
    var roots = [];
    allMsgs.forEach(function (m) {
      if (m.parent_id) {
        var pid = String(m.parent_id);
        if (!repliesByParent[pid]) repliesByParent[pid] = [];
        repliesByParent[pid].push(m);
      } else {
        roots.push(m);
      }
    });

    var openCount = roots.filter(function (t) { return String(t.status || 'OPEN').toUpperCase() !== 'RESOLVED'; }).length;
    var badgeEl = document.getElementById('brOpenCountBadge');
    if (badgeEl) badgeEl.textContent = String(openCount);

    var filtered = roots.filter(function (t) {
      var stOk = stFilter === 'ALL' || String(t.status || 'OPEN').toUpperCase() === stFilter;
      var deptOk = deptFilter === 'all' ||
        String(t.target_department || '').toLowerCase() === deptFilter ||
        String(t.sender_role || '').toLowerCase() === deptFilter;
      var qOk = !q ||
        String(t.subject || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.message || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.sender_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.reference_code || '').toLowerCase().indexOf(q) !== -1;
      return stOk && deptOk && qOk;
    });

    listEl.innerHTML = filtered.map(function (t) {
      var stUp = String(t.status || 'OPEN').toUpperCase();
      var prio = String(t.priority || 'normal').toLowerCase();
      var isResolved = stUp === 'RESOLVED';
      var isUrgent = prio === 'urgent' || prio === 'escalation';
      var replies = (repliesByParent[String(t.id)] || []).slice().reverse();
      var repliesHtml = replies.length
        ? '<div class="board-room-replies">' + replies.map(function (rep) {
          return (
            '<div class="board-room-reply">' +
              '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px;">' +
                '<strong>' + site.escapeHtml(rep.sender_name || 'Staff') + ' (' + site.escapeHtml(formatDeptLabel(rep.sender_role)) + ')</strong>' +
                '<span class="font-mono-num" style="font-size:0.75rem;color:var(--text-muted);">' + site.escapeHtml(String(rep.created_at || '').slice(0, 16).replace('T', ' ')) + '</span>' +
              '</div>' +
              '<div style="color:var(--text-secondary);">' + site.escapeHtml(rep.message || '') + '</div>' +
            '</div>'
          );
        }).join('') + '</div>'
        : '';

      return (
        '<article class="board-room-thread' + (isResolved ? ' is-resolved' : '') + (isUrgent ? ' priority-urgent' : '') + '">' +
          '<div class="board-room-head">' +
            '<div>' +
              '<h3 style="margin:0 0 4px;font-size:1.02rem;">' + site.escapeHtml(t.subject || 'Memo') + '</h3>' +
              '<div class="board-room-meta">' +
                '<span class="font-mono-num"><strong>' + site.escapeHtml(t.thread_code || ('BRD-' + t.id)) + '</strong></span>' +
                '<span class="role-tag role-' + site.escapeHtml(normalizeRole(t.sender_role)) + '">' + site.escapeHtml(formatDeptLabel(t.sender_role)) + '</span>' +
                '<span>&rarr; Target: <strong>' + site.escapeHtml(t.target_department === 'all' ? 'All Departments' : formatDeptLabel(t.target_department)) + '</strong></span>' +
                (t.reference_code ? '<span class="font-mono-num">Ref: ' + site.escapeHtml(t.reference_code) + '</span>' : '') +
                '<span class="font-mono-num">' + site.escapeHtml(String(t.created_at || '').slice(0, 16).replace('T', ' ')) + '</span>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;align-items:center;">' +
              (isUrgent ? '<span class="role-tag status-danger">' + site.escapeHtml(prio.toUpperCase()) + '</span>' : '') +
              statusTagHtml(stUp) +
            '</div>' +
          '</div>' +
          '<p class="board-room-body">' + site.escapeHtml(t.message || '') + '</p>' +
          repliesHtml +
          '<div class="board-room-actions">' +
            '<form class="br-reply-form" data-id="' + site.escapeHtml(t.id) + '" data-subject="' + site.escapeHtml(t.subject || '') + '" data-dept="' + site.escapeHtml(t.target_department || 'all') + '" style="display:flex;gap:8px;flex:1 1 280px;flex-wrap:wrap;">' +
              '<input type="text" class="br-reply-input" placeholder="Write departmental reply..." required style="flex:1 1 200px;min-height:36px;padding:6px 10px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--surface-input);color:var(--text-main);" />' +
              '<button type="submit" class="btn btn-outline btn-sm">Reply</button>' +
            '</form>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              (!isResolved && stUp !== 'IN_REVIEW' ? '<button type="button" class="btn btn-outline btn-sm br-status-btn" data-id="' + site.escapeHtml(t.id) + '" data-status="IN_REVIEW">Mark In Review</button>' : '') +
              (!isResolved ? '<button type="button" class="btn btn-primary btn-sm br-status-btn" data-id="' + site.escapeHtml(t.id) + '" data-status="RESOLVED">Resolve Thread</button>' : '<button type="button" class="btn btn-outline btn-sm br-status-btn" data-id="' + site.escapeHtml(t.id) + '" data-status="OPEN">Reopen</button>') +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('') || '<p style="font-size:0.9rem;color:var(--text-muted);margin:0;">No Board Room memos match the current filter.</p>';

    listEl.querySelectorAll('.br-reply-form').forEach(function (f) {
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var input = f.querySelector('.br-reply-input');
        var msg = input ? input.value.trim() : '';
        if (!msg) return;
        apiFetch('/api/staff/board-room', {
          method: 'POST',
          body: JSON.stringify({
            parent_id: Number(f.getAttribute('data-id')),
            subject: 'Re: ' + (f.getAttribute('data-subject') || 'Memo'),
            target_department: f.getAttribute('data-dept') || 'all',
            priority: 'normal',
            message: msg
          })
        })
          .then(function () {
            showToast('Reply posted to Board Room thread.', false);
            return refreshBoardRoom();
          })
          .catch(function (err) { showToast(err.message, true); });
      });
    });

    listEl.querySelectorAll('.br-status-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var nextSt = btn.getAttribute('data-status') || 'RESOLVED';
        apiFetch('/api/staff/board-room/' + encodeURIComponent(btn.getAttribute('data-id')), {
          method: 'PUT',
          body: JSON.stringify({ status: nextSt })
        })
          .then(function () {
            showToast('Thread marked ' + nextSt + '.', false);
            return refreshBoardRoom();
          })
          .catch(function (err) { showToast(err.message, true); });
      });
    });
  }

  function refreshBoardRoom() {
    return apiFetch('/api/staff/board-room')
      .then(function (res) {
        state.boardRoomMessages = (res && res.messages) || [];
        renderBoardRoom();
      })
      .catch(function (err) { showToast(err.message, true); });
  }

  window._renderShimogyV2All = function () {
    renderV2Overview();
    renderOpsDesk();
    renderTxInitiate();
    renderOpenAccount();
    renderManagerQueue();
    renderFinanceQueue();
    renderInternalAccounts();
    renderLedgerAndReceipts();
    renderAdvisoryPipeline();
    renderCommsModule();
    renderBoardRoom();
    renderGovernance();
  };

  function bindV2Events() {
    var txMem = document.getElementById('txMemberSelect');
    if (txMem) txMem.addEventListener('change', function () { populateTxAccountDropdown(txMem.value); });
    var txChanEl = document.getElementById('txChannelSelect');
    if (txChanEl) {
      txChanEl.addEventListener('change', syncTxChannelFields);
      syncTxChannelFields();
    }
    ['txAccountSelect', 'txServiceSelect', 'txServiceTeamSelect', 'txTypeSelect', 'txChannelSelect', 'txPaymentPhoneInput', 'txBankAccInput', 'txAmountInput', 'txBeneficiaryInput'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', updateTxSummaryCard);
        el.addEventListener('change', updateTxSummaryCard);
      }
    });
    var txForm = document.getElementById('txRequestForm');
    if (txForm) txForm.addEventListener('submit', function (e) { e.preventDefault(); submitTxRequest(true); });
    var txDraftBtn = document.getElementById('txSaveDraftBtn');
    if (txDraftBtn) txDraftBtn.addEventListener('click', function () { submitTxRequest(false); });
    var txCancelBtn = document.getElementById('txCancelEditBtn');
    if (txCancelBtn) txCancelBtn.addEventListener('click', function () {
      txForm.reset();
      document.getElementById('txEditId').value = '';
      document.getElementById('txFormTitle').textContent = 'Initiate Transaction Request';
      txCancelBtn.style.display = 'none';
      syncTxChannelFields();
      updateTxSummaryCard();
    });

    var oaDupBtn = document.getElementById('oaDupSearchBtn');
    if (oaDupBtn) oaDupBtn.addEventListener('click', function () {
      var q = (document.getElementById('oaDupSearchInput') && document.getElementById('oaDupSearchInput').value.trim()) || '';
      var box = document.getElementById('oaDupResults');
      if (q.length < 2) {
        if (box) { box.style.display = 'block'; box.textContent = 'Enter at least 2 characters to check for duplicates.'; }
        return;
      }
      apiFetch('/api/staff/accounts/duplicate-check?q=' + encodeURIComponent(q))
        .then(function (res) {
          var matches = (res && res.matches) || [];
          if (!box) return;
          box.style.display = 'block';
          if (!matches.length) {
            box.innerHTML = '<strong>Clear:</strong> No existing client profile or account matches "' + site.escapeHtml(q) + '".';
          } else {
            box.innerHTML = '<strong>Potential Duplicate Matches (' + matches.length + '):</strong><ul style="margin:6px 0 0 18px;">' +
              matches.map(function (m) {
                return '<li>' + site.escapeHtml((m.name || m.full_legal_name || '') + ' · ' + (m.phone || m.primary_phone || '') + (m.national_id ? ' · NIN ' + m.national_id : '') + (m.account_number ? ' · ' + m.account_number : '')) + '</li>';
              }).join('') + '</ul>';
          }
        })
        .catch(function (err) { showToast(err.message, true); });
    });

    var oaMemSel = document.getElementById('oaMemberSelect');
    if (oaMemSel) oaMemSel.addEventListener('change', function () {
      var m = (state.members || []).find(function (x) { return String(x.id) === String(oaMemSel.value); });
      if (m) {
        document.getElementById('oaFullName').value = m.name || '';
        document.getElementById('oaPhone').value = m.phone || '';
      }
    });
    var oaForm = document.getElementById('openAccountForm');
    if (oaForm) oaForm.addEventListener('submit', function (e) { e.preventDefault(); submitAccountApp(true); });
    var oaDraftBtn = document.getElementById('oaSaveDraftBtn');
    if (oaDraftBtn) oaDraftBtn.addEventListener('click', function () { submitAccountApp(false); });
    var oaCancelBtn = document.getElementById('oaCancelEditBtn');
    if (oaCancelBtn) oaCancelBtn.addEventListener('click', function () {
      oaForm.reset();
      document.getElementById('oaEditAppId').value = '';
      oaCancelBtn.style.display = 'none';
    });

    // Bulk Account Provisioning (Excel / CSV upload or pasted rows -> SIG-XXXX-XXXX-XXXX)
    var bulkUploadedRows = null;
    var bulkParsedRows = [];

    function normalizeBulkKey(k) {
      return String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    }

    function splitDelimitedLine(line, delim) {
      var out = [];
      var cur = '';
      var inQ = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line.charAt(i);
        if (ch === '"') {
          if (inQ && line.charAt(i + 1) === '"') {
            cur += '"';
            i += 1;
          } else {
            inQ = !inQ;
          }
        } else if (ch === delim && !inQ) {
          out.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      out.push(cur.trim());
      return out;
    }

    function parsePastedTextToRawObjects(rawText) {
      var lines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(function (l) { return l.trim().length > 0; });
      if (!lines.length) return [];
      var first = lines[0];
      var tabCount = (first.match(/\t/g) || []).length;
      var commaCount = (first.match(/,/g) || []).length;
      var semiCount = (first.match(/;/g) || []).length;
      var delim = tabCount >= commaCount && tabCount > 0 ? '\t' : (semiCount > commaCount ? ';' : ',');
      var cellsFirst = splitDelimitedLine(first, delim);
      var joinedHdr = cellsFirst.map(normalizeBulkKey).join('|');
      var hasHeader = joinedHdr.indexOf('name') !== -1 || joinedHdr.indexOf('phone') !== -1 || joinedHdr.indexOf('contact') !== -1 || joinedHdr.indexOf('product') !== -1;
      var headers = hasHeader ? cellsFirst : ['full_legal_name', 'primary_phone', 'email', 'national_id', 'address_location', 'occupation', 'product_type', 'account_number'];
      var startIdx = hasHeader ? 1 : 0;
      var result = [];
      for (var r = startIdx; r < lines.length; r++) {
        var vals = splitDelimitedLine(lines[r], delim);
        if (!vals.some(Boolean)) continue;
        var obj = {};
        for (var c = 0; c < headers.length; c++) {
          obj[headers[c]] = vals[c] !== undefined ? String(vals[c]).trim() : '';
        }
        result.push(obj);
      }
      return result;
    }

    function normalizeBulkRows(rawList) {
      return (rawList || []).map(function (item, idx) {
        var norm = {};
        Object.keys(item || {}).forEach(function (k) {
          norm[normalizeBulkKey(k)] = String(item[k] !== undefined && item[k] !== null ? item[k] : '').trim();
        });
        var fullName = norm.fulllegalname || norm.fullname || norm.name || norm.clientname || norm.client || norm.membername || '';
        var phone = norm.primaryphone || norm.phone || norm.phonenumber || norm.contact || norm.mobile || norm.tel || norm.telephone || '';
        var email = norm.email || norm.emailaddress || '';
        var nin = norm.nationalid || norm.nin || norm.idnumber || norm.nationalidnumber || '';
        var location = norm.addresslocation || norm.location || norm.address || norm.physicaladdress || norm.residence || 'Kampala';
        var occupation = norm.occupation || norm.job || norm.business || norm.businessactivity || '';
        var rawProd = norm.producttype || norm.product || norm.accounttype || norm.service || 'Secure Savings';
        var pLow = rawProd.toLowerCase();
        var productType = 'Secure Savings';
        if (pLow.indexOf('loan') !== -1) productType = 'Smart Loans';
        else if (pLow.indexOf('invest') !== -1) productType = 'Smart Investment Opportunities';
        else if (pLow.indexOf('cycle') !== -1) productType = 'Saving Cycles';
        var accNo = (norm.accountnumber || norm.accountno || norm.sigaccount || norm.account || '').toUpperCase();
        var digits = phone.replace(/\D/g, '');
        var issues = [];
        if (fullName.length < 2) issues.push('Missing Name');
        if (digits.length < 9) issues.push('Invalid Phone');
        if (accNo && !/^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(accNo)) issues.push('Bad SIG Format (auto-assigned)');
        return {
          rowNum: idx + 1,
          full_legal_name: fullName,
          primary_phone: phone,
          email: email,
          national_id: nin,
          address_location: location || 'Kampala',
          occupation: occupation,
          product_type: productType,
          account_number: /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(accNo) ? accNo : '',
          valid: fullName.length >= 2 && digits.length >= 9,
          issueText: issues.join(', ')
        };
      }).filter(function (x) {
        return x.full_legal_name || x.primary_phone || x.email || x.national_id;
      });
    }

    function renderBulkPreviewTable(rows) {
      bulkParsedRows = rows || [];
      var wrap = document.getElementById('oaBulkPreviewWrap');
      var tbody = document.getElementById('oaBulkPreviewBody');
      var summaryEl = document.getElementById('oaBulkValidationSummary');
      var submitBtn = document.getElementById('oaSubmitBulkBtn');
      if (!wrap || !tbody) return;
      if (!bulkParsedRows.length) {
        wrap.style.display = 'none';
        showToast('No client rows found in the uploaded file or pasted text.', true);
        return;
      }
      var validCount = bulkParsedRows.filter(function (r) { return r.valid; }).length;
      var badCount = bulkParsedRows.length - validCount;
      wrap.style.display = 'block';
      if (summaryEl) {
        summaryEl.innerHTML = '<span style="color:var(--success-text);">' + validCount + ' valid row(s) ready</span>' +
          (badCount ? ' · <span style="color:var(--danger-text);">' + badCount + ' row(s) missing name/phone</span>' : '');
      }
      if (submitBtn) submitBtn.disabled = validCount === 0;
      tbody.innerHTML = bulkParsedRows.slice(0, 100).map(function (r) {
        var accDisp = r.account_number ? r.account_number : 'Auto SIG-XXXX-XXXX-XXXX';
        var stBadge = r.valid
          ? '<span class="role-tag status-ok">Ready</span>' + (r.issueText ? '<div style="font-size:0.72rem;color:var(--text-muted);">' + site.escapeHtml(r.issueText) + '</div>' : '')
          : '<span class="role-tag status-danger">' + site.escapeHtml(r.issueText || 'Invalid') + '</span>';
        return '<tr>' +
          '<td>' + r.rowNum + '</td>' +
          '<td><strong>' + site.escapeHtml(r.full_legal_name || '--') + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.primary_phone || '--') + '</td>' +
          '<td>' + site.escapeHtml(r.email || '--') + (r.national_id ? '<div style="font-size:0.74rem;color:var(--text-muted);">NIN: ' + site.escapeHtml(r.national_id) + '</div>' : '') + '</td>' +
          '<td>' + site.escapeHtml(r.address_location || 'Kampala') + '</td>' +
          '<td>' + site.escapeHtml(r.product_type) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(accDisp) + '</td>' +
          '<td>' + stBadge + '</td>' +
        '</tr>';
      }).join('') + (bulkParsedRows.length > 100 ? '<tr><td colspan="8">Showing first 100 of ' + bulkParsedRows.length + ' parsed rows.</td></tr>' : '');
    }

    var oaTplBtn = document.getElementById('oaDownloadTemplateBtn');
    if (oaTplBtn) oaTplBtn.addEventListener('click', function () {
      var csvSample = [
        'Full Legal Name,Phone,Email,National ID,Location,Occupation,Product Type,Account Number',
        'Jane Namukasa,0772112233,jane@example.com,CM90012345ABCD,Kampala,Retail Merchant,Secure Savings,',
        'Peter Ssemakula,0752998877,peter@example.com,CM88054321WXYZ,Kawempe Tula,Farmer,Smart Investment Opportunities,SIG-0201-0001-0099'
      ].join('\n');
      var blob = new Blob([csvSample], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'shimogy_bulk_accounts_template.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    var oaBulkFile = document.getElementById('oaBulkFileInput');
    if (oaBulkFile) oaBulkFile.addEventListener('change', function (e) {
      var file = e.target && e.target.files && e.target.files[0];
      if (!file) return;
      var fname = String(file.name || '').toLowerCase();
      var resBox = document.getElementById('oaBulkResultBox');
      if (resBox) resBox.innerHTML = '';
      var reader = new FileReader();
      if (fname.endsWith('.csv') || fname.endsWith('.tsv') || fname.endsWith('.txt')) {
        reader.onload = function (ev) {
          var txt = String((ev && ev.target && ev.target.result) || '');
          var pasteEl = document.getElementById('oaBulkPasteInput');
          if (pasteEl) pasteEl.value = txt;
          bulkUploadedRows = parsePastedTextToRawObjects(txt);
          renderBulkPreviewTable(normalizeBulkRows(bulkUploadedRows));
        };
        reader.readAsText(file);
      } else {
        reader.onload = function (ev) {
          try {
            if (!window.XLSX || typeof window.XLSX.read !== 'function') {
              showToast('Excel parser still loading or unavailable. Please paste CSV/Excel rows or upload a CSV file.', true);
              return;
            }
            var data = new Uint8Array(ev.target.result);
            var wb = window.XLSX.read(data, { type: 'array' });
            var firstSheet = wb.SheetNames && wb.SheetNames[0];
            if (!firstSheet) {
              showToast('Uploaded workbook has no sheets.', true);
              return;
            }
            var jsonRows = window.XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
            bulkUploadedRows = jsonRows;
            renderBulkPreviewTable(normalizeBulkRows(jsonRows));
          } catch (parseErr) {
            showToast('Could not read Excel file: ' + ((parseErr && parseErr.message) || 'Invalid workbook'), true);
          }
        };
        reader.readAsArrayBuffer(file);
      }
    });

    var oaParseBtn = document.getElementById('oaParseBulkBtn');
    if (oaParseBtn) oaParseBtn.addEventListener('click', function () {
      var pasteText = (document.getElementById('oaBulkPasteInput') && document.getElementById('oaBulkPasteInput').value) || '';
      if (pasteText.trim()) {
        bulkUploadedRows = parsePastedTextToRawObjects(pasteText);
      }
      renderBulkPreviewTable(normalizeBulkRows(bulkUploadedRows || []));
    });

    var oaClearBtn = document.getElementById('oaClearBulkBtn');
    if (oaClearBtn) oaClearBtn.addEventListener('click', function () {
      bulkUploadedRows = null;
      bulkParsedRows = [];
      if (document.getElementById('oaBulkFileInput')) document.getElementById('oaBulkFileInput').value = '';
      if (document.getElementById('oaBulkPasteInput')) document.getElementById('oaBulkPasteInput').value = '';
      if (document.getElementById('oaBulkPreviewWrap')) document.getElementById('oaBulkPreviewWrap').style.display = 'none';
      if (document.getElementById('oaBulkPreviewBody')) document.getElementById('oaBulkPreviewBody').innerHTML = '';
      if (document.getElementById('oaBulkResultBox')) document.getElementById('oaBulkResultBox').innerHTML = '';
    });

    var oaSubmitBulkBtn = document.getElementById('oaSubmitBulkBtn');
    if (oaSubmitBulkBtn) oaSubmitBulkBtn.addEventListener('click', function () {
      var validRows = bulkParsedRows.filter(function (r) { return r.valid; });
      if (!validRows.length) {
        showToast('No valid rows ready to provision.', true);
        return;
      }
      var mode = (document.getElementById('oaBulkModeSelect') && document.getElementById('oaBulkModeSelect').value) || 'activate_now';
      var resBox = document.getElementById('oaBulkResultBox');
      oaSubmitBulkBtn.disabled = true;
      oaSubmitBulkBtn.textContent = 'Provisioning Batch...';
      apiFetch('/api/staff/accounts/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ mode: mode, rows: validRows })
      })
        .then(function (res) {
          var created = (res && res.createdAccounts) || [];
          var errs = (res && res.errors) || [];
          showToast((res && res.message) || ('Provisioned ' + created.length + ' account(s).'), false);
          if (resBox) {
            var accList = created.slice(0, 12).map(function (c) {
              return '<li><strong>' + site.escapeHtml(c.full_legal_name) + '</strong> (' + site.escapeHtml(c.primary_phone) + ') → <span class="font-mono-num">' + site.escapeHtml(c.account_number) + '</span> [' + site.escapeHtml(c.status) + ']</li>';
            }).join('');
            var errList = errs.slice(0, 8).map(function (er) {
              return '<li>Row ' + site.escapeHtml(er.row) + ' (' + site.escapeHtml(er.name || er.phone || '') + '): ' + site.escapeHtml(er.reason) + '</li>';
            }).join('');
            resBox.innerHTML =
              '<div class="alert-box alert-success">' +
                '<strong>' + site.escapeHtml((res && res.message) || 'Batch complete.') + '</strong>' +
                (accList ? '<ul style="margin:6px 0 0 18px;font-size:0.84rem;">' + accList + '</ul>' : '') +
              '</div>' +
              (errList ? '<div class="alert-box alert-error" style="margin-top:8px;"><strong>Skipped Rows (' + errs.length + '):</strong><ul style="margin:6px 0 0 18px;font-size:0.84rem;">' + errList + '</ul></div>' : '');
          }
          bulkUploadedRows = null;
          bulkParsedRows = [];
          if (document.getElementById('oaBulkFileInput')) document.getElementById('oaBulkFileInput').value = '';
          if (document.getElementById('oaBulkPasteInput')) document.getElementById('oaBulkPasteInput').value = '';
          if (document.getElementById('oaBulkPreviewWrap')) document.getElementById('oaBulkPreviewWrap').style.display = 'none';
          loadOverview();
        })
        .catch(function (err) {
          if (resBox) resBox.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Bulk import failed.') + '</div>';
          showToast((err && err.message) || 'Bulk import failed.', true);
        })
        .finally(function () {
          oaSubmitBulkBtn.disabled = false;
          oaSubmitBulkBtn.textContent = 'Provision Valid Accounts Batch';
        });
    });

    var mgrForm = document.getElementById('mgrDecisionForm');
    if (mgrForm) mgrForm.addEventListener('submit', function (e) {
      e.preventDefault();
      showToast('Select Approve, Return to Ops, or Reject to complete the decision.', false);
    });
    var mgrApp = document.getElementById('mgrApproveBtn');
    if (mgrApp) mgrApp.addEventListener('click', function () { submitManagerDecision('approve'); });
    var mgrRet = document.getElementById('mgrReturnBtn');
    if (mgrRet) mgrRet.addEventListener('click', function () { submitManagerDecision('return'); });
    var mgrRej = document.getElementById('mgrRejectBtn');
    if (mgrRej) mgrRej.addEventListener('click', function () { submitManagerDecision('reject'); });
    var mgrClose = document.getElementById('mgrClosePanelBtn');
    if (mgrClose) mgrClose.addEventListener('click', function () { document.getElementById('mgrDecisionPanel').style.display = 'none'; });

    var finPanel = document.getElementById('finExecutePanel');
    ['finActualChannel', 'finProviderTxId', 'finEvidenceKey', 'finActualAmount', 'finActualBeneficiary'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', function () { if (finPanel && finPanel._activeReq) updateFinanceChecklist(finPanel._activeReq); });
        el.addEventListener('change', function () { if (finPanel && finPanel._activeReq) updateFinanceChecklist(finPanel._activeReq); });
      }
    });
    var finForm = document.getElementById('finExecuteForm');
    if (finForm) finForm.addEventListener('submit', function (e) { e.preventDefault(); runFinanceAction('confirm'); });
    var finStart = document.getElementById('finStartBtn');
    if (finStart) finStart.addEventListener('click', function () { runFinanceAction('start'); });
    var finFail = document.getElementById('finFailBtn');
    if (finFail) finFail.addEventListener('click', function () { runFinanceAction('fail'); });
    var finCancel = document.getElementById('finCancelPanelBtn');
    if (finCancel) finCancel.addEventListener('click', function () { finPanel.style.display = 'none'; });

    var recLookupBtn = document.getElementById('receiptLookupBtn');
    if (recLookupBtn) recLookupBtn.addEventListener('click', function () {
      var q = (document.getElementById('receiptLookupInput') && document.getElementById('receiptLookupInput').value.trim()) || '';
      if (!q) return;
      var match = (state.receipts || []).find(function (r) {
        return String(r.receipt_number).toLowerCase() === q.toLowerCase() || String(r.member_name || '').toLowerCase().indexOf(q.toLowerCase()) !== -1;
      });
      openReceiptModal(match ? match.receipt_number : q);
    });

    var closeRecBtn = document.getElementById('closeReceiptModalBtn');
    if (closeRecBtn) closeRecBtn.addEventListener('click', function () { site.closeModal(document.getElementById('receiptModal')); });
    var savePdfBtn = document.getElementById('saveReceiptPdfBtn');
    if (savePdfBtn) savePdfBtn.addEventListener('click', function () {
      if (!activeReceiptPayload || !activeReceiptPayload.receipt) return;
      generateOfficialReceiptPdf(activeReceiptPayload);
    });
    var dlRecBtn = document.getElementById('downloadReceiptJsonBtn');
    if (dlRecBtn) dlRecBtn.addEventListener('click', function () {
      if (!activeReceiptPayload || !activeReceiptPayload.receipt) return;
      var blob = new Blob([JSON.stringify(activeReceiptPayload, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = (activeReceiptPayload.receipt.receipt_number || 'receipt') + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    var revForm = document.getElementById('adminReversalForm');
    if (revForm) revForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var reqId = Number(document.getElementById('revRequestSelect').value);
      var reason = document.getElementById('revReasonInput').value.trim();
      if (!reqId) return;
      apiFetch('/api/staff/reversals', {
        method: 'POST',
        body: JSON.stringify({ request_id: reqId, reason: reason })
      }).then(function (res) {
        revForm.reset();
        showToast('Reversal ' + ((res.reversal && res.reversal.reversal_code) || '') + ' posted.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var enqFilter = document.getElementById('enqFilterType');
    if (enqFilter) enqFilter.addEventListener('change', renderAdvisoryPipeline);
    var enqCancel = document.getElementById('enqCancelBtn');
    if (enqCancel) enqCancel.addEventListener('click', function () { document.getElementById('enqUpdatePanel').style.display = 'none'; });
    var enqForm = document.getElementById('enqUpdateForm');
    if (enqForm) enqForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var id = document.getElementById('enqEditId').value;
      var assigned = document.getElementById('enqEditAssigned').value;
      var feeReq = document.getElementById('enqEditFeeReqId').value;
      apiFetch('/api/staff/enquiries/' + encodeURIComponent(id), {
        method: 'PUT',
        body: JSON.stringify({
          status: document.getElementById('enqEditStatus').value,
          assigned_staff_id: assigned ? Number(assigned) : null,
          fee_request_id: feeReq ? Number(feeReq) : null,
          notes: document.getElementById('enqEditNotes').value.trim()
        })
      }).then(function () {
        document.getElementById('enqUpdatePanel').style.display = 'none';
        showToast('Enquiry pipeline updated (Balance impact: UGX 0).', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var csForm = document.getElementById('commsSingleForm');
    if (csForm) csForm.addEventListener('submit', function (e) {
      e.preventDefault();
      apiFetch('/api/staff/comms/send-single', {
        method: 'POST',
        body: JSON.stringify({
          recipient_phone: document.getElementById('csPhone').value.trim(),
          recipient_name: document.getElementById('csName').value.trim(),
          category: document.getElementById('csCategory').value,
          channel: document.getElementById('csChannel').value,
          body: document.getElementById('csBody').value.trim()
        })
      }).then(function (res) {
        csForm.reset();
        var dispStatus = res.smsStatus || res.whatsappStatus || (res.delivery && (res.delivery.delivery_status || res.delivery.status)) || 'SENT';
        showToast('Message dispatched (' + dispStatus + ').', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var ccForm = document.getElementById('commsConsentForm');
    if (ccForm) ccForm.addEventListener('submit', function (e) {
      e.preventDefault();
      apiFetch('/api/staff/comms/consent', {
        method: 'POST',
        body: JSON.stringify({
          phone: document.getElementById('ccPhone').value.trim(),
          member_name: document.getElementById('ccName').value.trim(),
          preferred_channel: document.getElementById('ccChannel').value,
          sms_opt_in: document.getElementById('ccSmsOpt').checked,
          whatsapp_opt_in: document.getElementById('ccWaOpt').checked,
          promotional_opt_in: document.getElementById('ccPromoOpt').checked,
          opted_out: document.getElementById('ccOptOut').checked
        })
      }).then(function () { showToast('Client communication preferences saved.', false); loadOverview(); })
        .catch(function (err) { showToast(err.message, true); });
    });

    var sendCampaignReq = function (action) {
      return apiFetch('/api/staff/comms/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          action: action,
          title: document.getElementById('campTitle').value.trim(),
          category: document.getElementById('campCategory').value,
          channel: document.getElementById('campChannel').value,
          body: document.getElementById('campBody').value.trim(),
          segment_filter: { product: document.getElementById('campFilterProduct').value.trim(), channel: document.getElementById('campChannel').value }
        })
      });
    };
    var campPrevBtn = document.getElementById('campPreviewBtn');
    if (campPrevBtn) campPrevBtn.addEventListener('click', function () {
      sendCampaignReq('preview').then(function (res) {
        var box = document.getElementById('campPreviewBox');
        if (box) {
          var cnt = Number(res.recipient_count !== undefined ? res.recipient_count : (res.eligibleCount || 0));
          box.style.display = 'block';
          box.textContent = 'Audience Preview: ' + cnt + ' eligible recipients (opted-out excluded automatically).';
        }
      }).catch(function (err) { showToast(err.message, true); });
    });
    var campForm = document.getElementById('commsCampaignForm');
    if (campForm) campForm.addEventListener('submit', function (e) {
      e.preventDefault();
      sendCampaignReq('create').then(function () {
        campForm.reset();
        var box = document.getElementById('campPreviewBox');
        if (box) box.style.display = 'none';
        showToast('Draft campaign saved.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var tplForm = document.getElementById('commsTemplateForm');
    if (tplForm) tplForm.addEventListener('submit', function (e) {
      e.preventDefault();
      apiFetch('/api/staff/comms/templates', {
        method: 'POST',
        body: JSON.stringify({
          template_code: document.getElementById('tplCode').value.trim(),
          title: document.getElementById('tplTitle').value.trim(),
          channel: document.getElementById('tplChannel').value,
          category: document.getElementById('tplCategory').value.trim(),
          body: document.getElementById('tplBody').value.trim()
        })
      }).then(function () { tplForm.reset(); showToast('Template version saved.', false); loadOverview(); })
        .catch(function (err) { showToast(err.message, true); });
    });

    var suForm = document.getElementById('staffUserCreateForm');
    if (suForm) suForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var phoneEl = document.getElementById('suPhone');
      var teamEl = document.getElementById('suServiceTeam');
      apiFetch('/api/staff/users', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('suName').value.trim(),
          email: document.getElementById('suEmail').value.trim(),
          role: document.getElementById('suRole').value,
          service_team: teamEl ? teamEl.value : '',
          password: document.getElementById('suPassword').value,
          phone: phoneEl ? phoneEl.value.trim() : '',
          approval_limit: Number(document.getElementById('suApprovalLimit').value || 0)
        })
      }).then(function () {
        suForm.reset();
        showToast('Staff / admin user created and credentials saved immediately.', false);
        loadOverview();
        loadAuthorizedAdmins();
      })
        .catch(function (err) { showToast(err.message, true); });
    });

    var govLimForm = document.getElementById('govLimitsForm');
    if (govLimForm) govLimForm.addEventListener('submit', function (e) {
      e.preventDefault();
      apiFetch('/api/staff/limits', {
        method: 'PUT',
        body: JSON.stringify({
          finance_simple_tx_limit: Number(document.getElementById('govSimpleTxLimitInput').value || 1000000),
          manager_expense_limit: Number(document.getElementById('govManagerExpenseLimitInput').value || 1000000)
        })
      }).then(function () {
        showToast('Approval & routing limits saved.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var verifyBkpBtn = document.getElementById('verifyBackupBtn');
    if (verifyBkpBtn) verifyBkpBtn.addEventListener('click', function () {
      apiFetch('/api/staff/backups/verify', { method: 'POST', body: JSON.stringify({}) })
        .then(function () { showToast('System backup integrity verified and logged.', false); loadOverview(); })
        .catch(function (err) { showToast(err.message, true); });
    });

    function triggerReportDownload(type, format, triggerBtn, retriedRefresh) {
      var token = getToken();
      if (!token) { showToast('Please sign in again to export reports.', true); return; }
      var fmt = String(format || 'csv').toLowerCase();
      var extMap = { word: 'doc', excel: 'xls', csv: 'csv', json: 'json' };
      var fileExt = extMap[fmt] || 'csv';
      if (triggerBtn) triggerBtn.disabled = true;
      site.apiFetch('/api/staff/reports/export?type=' + encodeURIComponent(type) + '&format=' + encodeURIComponent(fmt), {
        headers: { Authorization: 'Bearer ' + token }
      })
        .then(function (r) {
          if (r.status === 401 && !retriedRefresh && getRefreshToken()) {
            return tryRefreshAdminSession().then(function (newTok) {
              if (newTok) {
                triggerReportDownload(type, format, triggerBtn, true);
                return null;
              }
              throw new Error('Session expired. Please sign in again.');
            });
          }
          if (!r.ok) {
            return r.json().catch(function () { return {}; }).then(function (d) {
              throw new Error(d.error || 'Export denied (' + r.status + ').');
            });
          }
          var ct = String((r.headers && r.headers.get && r.headers.get('content-type')) || '').toLowerCase();
          if (ct.indexOf('application/json') !== -1 || typeof r.blob !== 'function') {
            if (typeof r.json === 'function' && ct.indexOf('application/json') !== -1) {
              return r.json().then(function (d) {
                if (fmt === 'json') {
                  var rawJson = typeof d === 'string' ? d : JSON.stringify(d, null, 2);
                  return new Blob([rawJson], { type: 'application/json;charset=utf-8' });
                }
                if (d && typeof d.csv === 'string') {
                  var mimeMap = {
                    word: 'application/msword;charset=utf-8',
                    excel: 'application/vnd.ms-excel;charset=utf-8',
                    csv: 'text/csv;charset=utf-8'
                  };
                  return new Blob([d.csv], { type: mimeMap[fmt] || 'text/csv;charset=utf-8' });
                }
                if (d && typeof d.content === 'string') {
                  return new Blob([d.content], { type: 'application/octet-stream' });
                }
                return new Blob([JSON.stringify(d || {}, null, 2)], { type: 'application/json;charset=utf-8' });
              });
            }
            if (typeof r.text === 'function') {
              return r.text().then(function (txt) {
                return new Blob([String(txt || '')], { type: 'application/octet-stream' });
              });
            }
          }
          return r.blob();
        })
        .then(function (blob) {
          if (!blob) return;
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = 'shimogy_' + type + '_' + new Date().toISOString().slice(0, 10) + '.' + fileExt;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
          showToast('Report ' + type + '.' + fileExt + ' downloaded.', false);
        })
        .catch(function (err) { showToast(err.message, true); })
        .finally(function () { if (triggerBtn) triggerBtn.disabled = false; });
    }

    var dlExpBtn = document.getElementById('downloadReportExportBtn');
    if (dlExpBtn) dlExpBtn.addEventListener('click', function () {
      var type = document.getElementById('expTypeSelect').value;
      var format = document.getElementById('expFormatSelect').value;
      triggerReportDownload(type, format, dlExpBtn);
    });
    var dlAudCsvBtn = document.getElementById('downloadAuditCsvBtn');
    if (dlAudCsvBtn) dlAudCsvBtn.addEventListener('click', function () {
      triggerReportDownload('audit', 'csv', dlAudCsvBtn);
    });
    var dlAudWordBtn = document.getElementById('downloadAuditWordBtn');
    if (dlAudWordBtn) dlAudWordBtn.addEventListener('click', function () {
      triggerReportDownload('audit', 'word', dlAudWordBtn);
    });
    var dlAudExcelBtn = document.getElementById('downloadAuditExcelBtn');
    if (dlAudExcelBtn) dlAudExcelBtn.addEventListener('click', function () {
      triggerReportDownload('audit', 'excel', dlAudExcelBtn);
    });
    var dlAudJsonBtn = document.getElementById('downloadAuditJsonBtn');
    if (dlAudJsonBtn) dlAudJsonBtn.addEventListener('click', function () {
      triggerReportDownload('audit', 'json', dlAudJsonBtn);
    });

    // Quick WhatsApp Video Call icons (Account Opening & Advisory Enquiry)
    var oaWaBtn = document.getElementById('oaWhatsappVideoBtn');
    if (oaWaBtn) oaWaBtn.addEventListener('click', function () {
      var phone = (document.getElementById('oaPhone') && document.getElementById('oaPhone').value.trim()) || '';
      var digits = normalizeWaDigits(phone);
      if (digits.length < 10) {
        showToast('Enter a valid client phone number first to place a quick WhatsApp Video Call.', true);
        return;
      }
      openExternalLinkSafe('https://wa.me/' + digits);
    });
    var enqWaBtn = document.getElementById('enqWhatsappVideoBtn');
    if (enqWaBtn) enqWaBtn.addEventListener('click', function () {
      var digits = normalizeWaDigits(activeEnquiryPhone || '');
      if (digits.length < 10) {
        showToast('Client phone number unavailable for this enquiry.', true);
        return;
      }
      openExternalLinkSafe('https://wa.me/' + digits);
    });

    // Tech & Market Social Platform Buttons (no open URLs exposed in UI) & Word/Excel reports
    document.querySelectorAll('.tm-social-platform-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var plat = String(btn.getAttribute('data-platform') || '').toLowerCase();
        var resolveAndOpen = function (stObj) {
          var s = stObj || {};
          var url = '';
          if (plat === 'facebook') url = s.social_facebook || '';
          else if (plat === 'tiktok') url = s.social_tiktok || '';
          else if (plat === 'youtube') url = s.social_youtube || '';
          else if (plat === 'instagram') url = s.social_instagram || '';
          else if (plat === 'whatsapp') {
            var d = normalizeWaDigits(s.whatsapp_number || '256752259416');
            url = d ? ('https://wa.me/' + d) : '';
          }
          if (!url) {
            showToast('Platform profile link not yet configured by MD / Board.', true);
            return;
          }
          openExternalLinkSafe(url);
        };
        if (state.settings && (state.settings.social_facebook || state.settings.whatsapp_number)) {
          resolveAndOpen(state.settings);
        } else {
          site.fetchSiteData().then(function (d) { resolveAndOpen((d && d.settings) || {}); })
            .catch(function () { showToast('Could not open platform channel right now.', true); });
        }
      });
    });
    var tmWordBtn = document.getElementById('tmDownloadWordBtn');
    if (tmWordBtn) tmWordBtn.addEventListener('click', function () {
      var t = (document.getElementById('tmReportTypeSelect') && document.getElementById('tmReportTypeSelect').value) || 'cms_summary';
      triggerReportDownload(t, 'word', tmWordBtn);
    });
    var tmExcelBtn = document.getElementById('tmDownloadExcelBtn');
    if (tmExcelBtn) tmExcelBtn.addEventListener('click', function () {
      var t = (document.getElementById('tmReportTypeSelect') && document.getElementById('tmReportTypeSelect').value) || 'cms_summary';
      triggerReportDownload(t, 'excel', tmExcelBtn);
    });

    // Operations Department: Team Pills, Strict Phone Lookup, Appointments & Reports
    var opsPillsBox = document.getElementById('opsTeamPills');
    if (opsPillsBox) {
      opsPillsBox.querySelectorAll('button[data-ops-team]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          activeOpsTeam = btn.getAttribute('data-ops-team') || 'all';
          opsPillsBox.querySelectorAll('button[data-ops-team]').forEach(function (b) {
            b.classList.toggle('active', b === btn);
          });
          renderOpsDesk();
        });
      });
    }

    var opsLookupForm = document.getElementById('opsPhoneLookupForm');
    if (opsLookupForm) opsLookupForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var phoneVal = (document.getElementById('opsPhoneLookupInput') && document.getElementById('opsPhoneLookupInput').value.trim()) || '';
      var out = document.getElementById('opsPhoneLookupResult');
      if (!phoneVal || !out) return;
      out.innerHTML = '<div style="font-size:0.84rem;color:var(--text-muted);">Checking client phone or SIG account number...</div>';
      apiFetch('/api/staff/ops/client-lookup?q=' + encodeURIComponent(phoneVal))
        .then(function (res) {
          var mem = (res && res.member) || {};
          var accs = (res && res.accounts) || [];
          var last = res && res.last_transaction;
          var digits = normalizeWaDigits(mem.phone || phoneVal);
          var waAnchor = digits.length >= 10
            ? '<a class="wa-video-btn" href="https://wa.me/' + encodeURIComponent(digits) + '" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">' +
                '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.54 15.2L2 22l4.94-1.3A10 10 0 1 0 12 2zm4.8 13.7c-.2.6-1.2 1.1-1.7 1.2-.5.1-1 .1-1.7-.1-.4-.1-1-.3-1.7-.6-3-1.3-5-4.3-5.1-4.5-.2-.2-1.2-1.6-1.2-3 0-1.4.7-2.1 1-2.4.2-.3.6-.4.8-.4h.6c.2 0 .5 0 .7.5.2.6.8 2 .9 2.2.1.2.1.4 0 .6-.1.2-.2.4-.4.6l-.4.5c-.2.2-.3.4-.1.7.2.3.8 1.4 1.8 2.2 1.2 1.1 2.2 1.4 2.5 1.6.3.1.5.1.7-.1l.8-.9c.2-.3.5-.2.8-.1.3.1 2 .9 2.3 1.1.3.2.5.3.6.4.1.2.1.8-.1 1.4z"/></svg>' +
                '<span>WhatsApp Video</span>' +
              '</a>'
            : '';
          var accsHtml = accs.length
            ? '<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle);font-size:0.83rem;">' +
                '<strong>Client Accounts (' + accs.length + '):</strong>' +
                '<ul style="margin:6px 0 0 16px;padding:0;display:grid;gap:6px;">' +
                  accs.map(function (a) {
                    return '<li style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
                      '<span><strong class="font-mono-num">' + site.escapeHtml(a.account_number) + '</strong> · ' + site.escapeHtml(a.product_type || 'Savings') + ' · <strong class="tabular-nums">' + site.formatUGX(a.balance || 0) + '</strong></span>' +
                      '<button type="button" class="btn btn-outline btn-sm ops-jump-tx-btn" data-member-id="' + site.escapeHtml(mem.id || '') + '" data-account-id="' + site.escapeHtml(a.id || '') + '" style="padding:3px 10px;min-height:28px;font-size:0.75rem;">Initiate Tx</button>' +
                    '</li>';
                  }).join('') +
                '</ul>' +
              '</div>'
            : '<div style="margin-top:8px;font-size:0.82rem;color:var(--text-muted);">No SIG-... account linked yet. <button type="button" class="btn btn-outline btn-sm ops-jump-tx-btn" data-member-id="' + site.escapeHtml(mem.id || '') + '" data-account-id="" style="padding:3px 10px;min-height:28px;font-size:0.75rem;margin-left:6px;">Initiate Profile Tx</button></div>';
          var lastHtml = last
            ? '<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle);font-size:0.84rem;">' +
                '<strong>Last Transaction:</strong> ' + site.escapeHtml(last.type || '--') +
                ' · <strong>' + site.formatUGX(last.amount || 0) + '</strong>' +
                ' · <span class="font-mono-num">' + site.escapeHtml(last.number || '--') + '</span>' +
                ' · ' + site.escapeHtml(last.service || '--') +
                ' (' + site.escapeHtml(String(last.date || '').slice(0, 16).replace('T', ' ')) + ' · ' + site.escapeHtml(last.status || '') + ')' +
              '</div>'
            : '<div style="margin-top:8px;font-size:0.84rem;color:var(--text-muted);">No posted or pending transactions recorded for this client yet.</div>';
          out.innerHTML =
            '<div class="summary-confirm-box">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
                '<div>' +
                  '<strong>' + site.escapeHtml(mem.name || 'Verified Client') + '</strong>' +
                  ' <span class="font-mono-num" style="font-size:0.82rem;color:var(--text-muted);">(' + site.escapeHtml(mem.phone || phoneVal) + ')</span>' +
                  '<div style="margin-top:4px;font-size:0.92rem;">Portfolio Balance: <strong class="tabular-nums">' + site.formatUGX(mem.balance || 0) + '</strong></div>' +
                '</div>' +
                waAnchor +
              '</div>' +
              accsHtml +
              lastHtml +
            '</div>';
          out.querySelectorAll('.ops-jump-tx-btn').forEach(function (jBtn) {
            jBtn.addEventListener('click', function () {
              var mId = jBtn.getAttribute('data-member-id');
              var aId = jBtn.getAttribute('data-account-id');
              switchTab('tab-tx-initiate', 'Initiate Transaction');
              var memSelectEl = document.getElementById('txMemberSelect');
              if (memSelectEl && mId) {
                memSelectEl.value = String(mId);
                populateTxAccountDropdown(mId, aId || '');
              }
            });
          });
        })
        .catch(function (err) {
          out.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Client phone or account number not recognized.') + '</div>';
        });
    });

    var opsAptForm = document.getElementById('opsAptForm');
    if (opsAptForm) opsAptForm.addEventListener('submit', function (e) {
      e.preventDefault();
      apiFetch('/api/staff/appointments', {
        method: 'POST',
        body: JSON.stringify({
          client_name: document.getElementById('opsAptName').value.trim(),
          client_phone: document.getElementById('opsAptPhone').value.trim(),
          scheduled_for: document.getElementById('opsAptDateTime').value,
          consultation_type: document.getElementById('opsAptType').value,
          topic: document.getElementById('opsAptTopic').value.trim(),
          notes: document.getElementById('opsAptNotes').value.trim()
        })
      }).then(function (res) {
        opsAptForm.reset();
        showToast('Advisory appointment ' + ((res && res.appointment && res.appointment.appointment_code) || '') + ' scheduled with live countdown.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var opsWordBtn = document.getElementById('opsDownloadWordBtn');
    if (opsWordBtn) opsWordBtn.addEventListener('click', function () {
      var t = (document.getElementById('opsReportTypeSelect') && document.getElementById('opsReportTypeSelect').value) || 'transactions';
      triggerReportDownload(t, 'word', opsWordBtn);
    });
    var opsExcelBtn = document.getElementById('opsDownloadExcelBtn');
    if (opsExcelBtn) opsExcelBtn.addEventListener('click', function () {
      var t = (document.getElementById('opsReportTypeSelect') && document.getElementById('opsReportTypeSelect').value) || 'transactions';
      triggerReportDownload(t, 'excel', opsExcelBtn);
    });

    // Manager Oversight, Account No Lookup, Appointment Edits, Task Assignment & Reports
    var mgrSimpleSearch = document.getElementById('mgrSimpleSearchInput');
    if (mgrSimpleSearch) mgrSimpleSearch.addEventListener('input', renderManagerQueue);

    var mgrAccForm = document.getElementById('mgrAccLookupForm');
    if (mgrAccForm) mgrAccForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var accNo = (document.getElementById('mgrAccLookupInput') && document.getElementById('mgrAccLookupInput').value.trim()) || '';
      var out = document.getElementById('mgrAccLookupResult');
      if (!accNo || !out) return;
      out.innerHTML = '<div style="font-size:0.84rem;color:var(--text-muted);">Searching full client records for ' + site.escapeHtml(accNo) + '...</div>';
      apiFetch('/api/staff/manager/client-by-account?account_number=' + encodeURIComponent(accNo))
        .then(function (res) {
          var mem = (res && res.member) || {};
          var accs = res.accounts || [];
          var invs = res.investments || [];
          var savs = res.savings || [];
          var loans = res.loans || [];
          var cycs = res.cycles || res.memberCycles || [];
          var recs = res.receipts || [];
          var txs = res.transaction_requests || res.transactionRequests || [];
          out.innerHTML =
            '<div class="summary-confirm-box">' +
              '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:10px;">' +
                '<div>' +
                  '<h3 style="margin:0;">' + site.escapeHtml(mem.name || 'Client') + '</h3>' +
                  '<div style="font-size:0.84rem;color:var(--text-muted);">Phone: ' + site.escapeHtml(mem.phone || '--') + ' · Location: ' + site.escapeHtml(mem.location || '--') + ' · Status: ' + site.escapeHtml(mem.status || 'active') + '</div>' +
                '</div>' +
                '<div style="text-align:right;">' +
                  '<div style="font-size:0.78rem;color:var(--text-muted);">Total Portfolio Balance</div>' +
                  '<strong style="font-size:1.1rem;" class="tabular-nums">' + site.formatUGX(mem.balance || 0) + '</strong>' +
                '</div>' +
              '</div>' +
              '<div class="form-grid" style="font-size:0.82rem;">' +
                '<div><strong>Linked Accounts (' + accs.length + '):</strong> ' + (accs.map(function (a) { return a.account_number + ' (' + a.product_type + ': ' + site.formatUGX(a.balance || 0) + ')'; }).join('; ') || 'None') + '</div>' +
                '<div><strong>Investments (' + invs.length + '):</strong> ' + (invs.map(function (i) { return (i.plan_name || 'Plan') + ' ' + site.formatUGX(i.amount || 0) + ' [' + i.status + ']'; }).join('; ') || 'None') + '</div>' +
                '<div><strong>Savings (' + savs.length + '):</strong> ' + (savs.map(function (s) { return (s.account_type || 'Savings') + ' ' + site.formatUGX(s.balance !== undefined ? s.balance : (s.amount || 0)); }).join('; ') || 'None') + '</div>' +
                '<div><strong>Loans (' + loans.length + '):</strong> ' + (loans.map(function (l) { return site.formatUGX(l.amount !== undefined ? l.amount : (l.principal || 0)) + ' (' + l.status + ')'; }).join('; ') || 'None') + '</div>' +
                '<div><strong>Cycles (' + cycs.length + '):</strong> ' + (cycs.map(function (c) { return (c.cycle_name || 'Cycle') + ' ' + site.formatUGX(c.contribution !== undefined ? c.contribution : (c.amount_per_cycle || 0)); }).join('; ') || 'None') + '</div>' +
                '<div><strong>Recent Receipts (' + recs.length + '):</strong> ' + (recs.slice(0, 4).map(function (r) { return r.receipt_number + ' (' + site.formatUGX(r.amount || 0) + ')'; }).join('; ') || 'None') + '</div>' +
              '</div>' +
              '<div style="margin-top:8px;font-size:0.8rem;color:var(--text-muted);">Recent Tx Requests (' + txs.length + '): ' + site.escapeHtml(txs.slice(0, 5).map(function (t) { return (t.request_code || ('#' + t.id)) + ' ' + t.transaction_type + ' ' + site.formatUGX(t.amount || 0) + ' [' + t.status + ']'; }).join(' | ') || 'None') + '</div>' +
            '</div>';
        })
        .catch(function (err) {
          out.innerHTML = '<div class="alert-box alert-error">' + site.escapeHtml((err && err.message) || 'Account number not found.') + '</div>';
        });
    });

    var mgrAptForm = document.getElementById('mgrAptEditForm');
    if (mgrAptForm) mgrAptForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var aptId = document.getElementById('mgrAptEditId').value;
      if (!aptId) return;
      apiFetch('/api/staff/appointments/' + encodeURIComponent(aptId), {
        method: 'PUT',
        body: JSON.stringify({
          scheduled_for: document.getElementById('mgrAptEditWhen').value,
          status: document.getElementById('mgrAptEditStatus').value,
          topic: document.getElementById('mgrAptEditTopic').value.trim(),
          manager_notes: document.getElementById('mgrAptEditNotes').value.trim()
        })
      }).then(function () {
        document.getElementById('mgrAptEditPanel').style.display = 'none';
        showToast('Appointment confirmed and saved by Manager.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });
    var mgrAptClose = document.getElementById('mgrAptCloseBtn');
    if (mgrAptClose) mgrAptClose.addEventListener('click', function () {
      document.getElementById('mgrAptEditPanel').style.display = 'none';
    });

    var taskStaffSel = document.getElementById('taskStaffSelect');
    if (taskStaffSel) taskStaffSel.addEventListener('change', function () {
      var opt = taskStaffSel.options[taskStaffSel.selectedIndex];
      var dept = opt ? opt.getAttribute('data-dept') : '';
      var deptSel = document.getElementById('taskDeptSelect');
      if (dept && deptSel) deptSel.value = dept;
    });

    var taskForm = document.getElementById('staffTaskForm');
    if (taskForm) taskForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var assignedId = document.getElementById('taskStaffSelect').value;
      apiFetch('/api/staff/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('taskTitleInput').value.trim(),
          assigned_to_id: assignedId ? Number(assignedId) : null,
          assigned_department: document.getElementById('taskDeptSelect').value,
          priority: document.getElementById('taskPrioritySelect').value,
          due_date: document.getElementById('taskDueInput').value || '',
          details: document.getElementById('taskDetailsInput').value.trim()
        })
      }).then(function (res) {
        taskForm.reset();
        showToast('Duty ' + ((res && res.task && res.task.task_code) || '') + ' assigned and staff notified.', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var mgrWordBtn = document.getElementById('mgrDownloadWordBtn');
    if (mgrWordBtn) mgrWordBtn.addEventListener('click', function () {
      var t = (document.getElementById('mgrReportTypeSelect') && document.getElementById('mgrReportTypeSelect').value) || 'transactions';
      triggerReportDownload(t, 'word', mgrWordBtn);
    });
    var mgrExcelBtn = document.getElementById('mgrDownloadExcelBtn');
    if (mgrExcelBtn) mgrExcelBtn.addEventListener('click', function () {
      var t = (document.getElementById('mgrReportTypeSelect') && document.getElementById('mgrReportTypeSelect').value) || 'transactions';
      triggerReportDownload(t, 'excel', mgrExcelBtn);
    });
    var mgrCsvBtn = document.getElementById('mgrDownloadCsvBtn');
    if (mgrCsvBtn) mgrCsvBtn.addEventListener('click', function () {
      var t = (document.getElementById('mgrReportTypeSelect') && document.getElementById('mgrReportTypeSelect').value) || 'transactions';
      triggerReportDownload(t, 'csv', mgrCsvBtn);
    });

    // Finance Internal Accounts Form, Staff Auto-Fill & Export
    var ieStaffSel = document.getElementById('ieStaffSelect');
    if (ieStaffSel) ieStaffSel.addEventListener('change', function () {
      var opt = ieStaffSel.options[ieStaffSel.selectedIndex];
      if (!opt || !opt.value) return;
      var scEl = document.getElementById('ieStaffCode');
      var snEl = document.getElementById('ieStaffName');
      var dpEl = document.getElementById('ieDepartment');
      var spEl = document.getElementById('ieScope');
      if (scEl) scEl.value = opt.getAttribute('data-code') || '';
      if (snEl) snEl.value = opt.getAttribute('data-name') || '';
      if (dpEl && opt.getAttribute('data-dept')) dpEl.value = opt.getAttribute('data-dept');
      if (spEl) spEl.value = 'STAFF';
    });

    var ieForm = document.getElementById('internalExpenseForm');
    if (ieForm) ieForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var staffId = document.getElementById('ieStaffSelect').value;
      apiFetch('/api/staff/internal-expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: document.getElementById('ieCategory').value,
          account_scope: document.getElementById('ieScope').value,
          department: document.getElementById('ieDepartment').value,
          staff_id: staffId ? Number(staffId) : null,
          staff_code: document.getElementById('ieStaffCode').value.trim(),
          staff_name: document.getElementById('ieStaffName').value.trim(),
          amount: Number(document.getElementById('ieAmount').value || 0),
          currency: document.getElementById('ieCurrency').value,
          tx_date: document.getElementById('ieDate').value,
          reason: document.getElementById('ieReason').value.trim()
        })
      }).then(function (res) {
        ieForm.reset();
        var exp = res && res.expense;
        var st = exp ? exp.status : 'PENDING';
        showToast('Internal entry ' + (exp ? exp.expense_code : '') + ' logged (' + st + ').', false);
        loadOverview();
      }).catch(function (err) { showToast(err.message, true); });
    });

    var ieSearch = document.getElementById('ieSearchInput');
    if (ieSearch) ieSearch.addEventListener('input', renderInternalAccounts);
    var ieWordBtn = document.getElementById('ieExportWordBtn');
    if (ieWordBtn) ieWordBtn.addEventListener('click', function () { triggerReportDownload('internal_expenses', 'word', ieWordBtn); });
    var ieExcelBtn = document.getElementById('ieExportExcelBtn');
    if (ieExcelBtn) ieExcelBtn.addEventListener('click', function () { triggerReportDownload('internal_expenses', 'excel', ieExcelBtn); });
    var ieCsvBtn = document.getElementById('ieExportCsvBtn');
    if (ieCsvBtn) ieCsvBtn.addEventListener('click', function () { triggerReportDownload('internal_expenses', 'csv', ieCsvBtn); });

    var brForm = document.getElementById('boardRoomForm');
    if (brForm) {
      brForm.addEventListener('submit', function (e) {
        e.preventDefault();
        apiFetch('/api/staff/board-room', {
          method: 'POST',
          body: JSON.stringify({
            target_department: document.getElementById('brTargetDept').value,
            priority: document.getElementById('brPriority').value,
            subject: document.getElementById('brSubject').value.trim(),
            reference_code: document.getElementById('brReference').value.trim(),
            message: document.getElementById('brMessage').value.trim()
          })
        })
          .then(function () {
            brForm.reset();
            showToast('Memo posted to Inter-Department Board Room.', false);
            activateSubtabInContainer(document.getElementById('tab-board-room'), 'br-sub-feed');
            return refreshBoardRoom();
          })
          .catch(function (err) { showToast(err.message, true); });
      });
    }
    var brRefreshBtn = document.getElementById('brRefreshBtn');
    if (brRefreshBtn) brRefreshBtn.addEventListener('click', refreshBoardRoom);

    var bindToolbarFilter = function (id, evt, handler) {
      var el = document.getElementById(id);
      if (el) el.addEventListener(evt, handler);
    };
    bindToolbarFilter('brSearchInput', 'input', renderBoardRoom);
    bindToolbarFilter('brFilterDept', 'change', renderBoardRoom);
    bindToolbarFilter('brFilterStatus', 'change', renderBoardRoom);
    bindToolbarFilter('updatesSearchInput', 'input', renderUpdates);
    bindToolbarFilter('updatesCategoryFilter', 'change', renderUpdates);
    bindToolbarFilter('adminLoansSearchInput', 'input', renderAdminLoans);
    bindToolbarFilter('adminLoansStatusFilter', 'change', renderAdminLoans);
    bindToolbarFilter('reqSearchInput', 'input', renderRequests);
    bindToolbarFilter('reqStatusFilter', 'change', renderRequests);
    bindToolbarFilter('txReqSearchInput', 'input', renderTxInitiate);
    bindToolbarFilter('txReqStatusFilter', 'change', renderTxInitiate);
    bindToolbarFilter('oaSearchInput', 'input', renderOpenAccount);
    bindToolbarFilter('oaStatusFilter', 'change', renderOpenAccount);
    bindToolbarFilter('mgrQueueSearchInput', 'input', renderManagerQueue);
    bindToolbarFilter('finQueueSearchInput', 'input', renderFinanceQueue);
    bindToolbarFilter('receiptLookupInput', 'input', renderLedgerAndReceipts);
    bindToolbarFilter('ledgerSearchInput', 'input', renderLedgerAndReceipts);
    bindToolbarFilter('enqSearchInput', 'input', renderAdvisoryPipeline);
    bindToolbarFilter('commsDelSearchInput', 'input', renderCommsModule);
    bindToolbarFilter('commsDelChannelFilter', 'change', renderCommsModule);
    bindToolbarFilter('govAuditSearchInput', 'input', renderGovernance);
    bindRealTimeChatEvents();
  }

  /* ================================================================
     REAL-TIME STAFF WHATSAPP-STYLE GROUP CHAT & MD/ADMIN CLIENT INBOX
     ================================================================ */
  var STAFF_CHANNEL_INFO = {
    general: 'Cross-department live coordination across all SHIMOGY staff',
    operations: 'Teller intake, member registration & front-office handoffs',
    manager: 'Transaction approvals, risk reviews & escalations',
    finance: 'Cash Desk, Mobile Money, Bank payouts & receipt verification',
    tech_market: 'Website CMS publishing, hero campaigns & PWA broadcasts',
    leadership: 'Confidential channel restricted to Managing Director & Board Admin'
  };

  function isTabVisible(tabId) {
    var ws = document.getElementById('adminWorkspaceView');
    var p = document.getElementById(tabId);
    return !!(ws && ws.style.display !== 'none' && p && p.classList.contains('active'));
  }

  function renderStaffOnlineList() {
    var listEl = document.getElementById('staffOnlineList');
    var countEl = document.getElementById('staffOnlineCount');
    var users = state.onlineStaffUsers || [];
    if (countEl) countEl.textContent = String(users.length);
    if (!listEl) return;
    listEl.innerHTML = users.length
      ? users.map(function (u) {
          var dept = normalizeRole(u.dept || u.role || 'operations');
          return (
            '<div class="wa-presence-item">' +
              '<span class="wa-presence-dot" aria-hidden="true"></span>' +
              '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + site.escapeHtml(u.name || 'Staff') + '</span>' +
              '<span class="role-tag role-' + site.escapeHtml(dept) + '" style="font-size:0.62rem;padding:1px 5px;">' + site.escapeHtml(formatDeptLabel(dept)) + '</span>' +
            '</div>'
          );
        }).join('')
      : '<div style="font-size:0.78rem;color:var(--text-muted);">No other staff active right now</div>';
  }

  function updateStaffChatBadges() {
    var total = 0;
    Object.keys(staffChatUnreadByChannel).forEach(function (ch) {
      var n = Number(staffChatUnreadByChannel[ch] || 0);
      total += n;
      var chBadge = document.querySelector('[data-ch-unread="' + ch + '"]');
      if (chBadge) {
        chBadge.textContent = String(n);
        chBadge.classList.toggle('is-zero', n <= 0);
      }
    });
    var mainBadge = document.getElementById('staffChatUnreadBadge');
    if (mainBadge) mainBadge.textContent = String(total);
  }

  function updateClientInboxBadge(count) {
    state.clientChatUnreadCount = Math.max(0, Number(count || 0));
    var badge = document.getElementById('clientChatInboxBadge');
    if (badge) badge.textContent = String(state.clientChatUnreadCount);
  }

  function setStaffReplyTarget(msg) {
    staffChatReplyTarget = msg || null;
    var bar = document.getElementById('staffChatReplyBar');
    var prev = document.getElementById('staffChatReplyPreview');
    if (!bar || !prev) return;
    if (!msg) {
      bar.style.display = 'none';
      prev.textContent = '';
      return;
    }
    prev.textContent = 'Replying to ' + (msg.sender_name || 'Staff') + ': ' + String(msg.message || '[Attachment]').slice(0, 80);
    bar.style.display = 'flex';
  }

  function renderStaffGroupMessages(channel) {
    var ch = channel || activeStaffChannel || 'general';
    var titleEl = document.getElementById('staffChatActiveTitle');
    var descEl = document.getElementById('staffChatActiveDesc');
    var inpEl = document.getElementById('staffChatInput');
    if (titleEl) titleEl.textContent = '#' + ch;
    if (descEl) descEl.textContent = STAFF_CHANNEL_INFO[ch] || 'Department team channel';
    if (inpEl) inpEl.placeholder = 'Message #' + ch + '...';

    var listEl = document.getElementById('staffChatMessages');
    if (!listEl) return;
    var msgs = staffChatMessagesByChannel[ch] || [];
    if (!msgs.length) {
      listEl.innerHTML =
        '<div class="panel-card" style="margin:auto;max-width:440px;text-align:center;">' +
          '<h3 style="margin-bottom:6px;">#' + site.escapeHtml(ch) + ' Team Channel</h3>' +
          '<p style="font-size:0.86rem;color:var(--text-muted);margin:0;">Start real-time team coordination in #' + site.escapeHtml(ch) + '. Attach files or tag transaction references directly.</p>' +
        '</div>';
      return;
    }
    var myId = state.staffUser ? Number(state.staffUser.id) : -1;
    var canModerate = !!(state.staffUser && isMdAdmin(state.staffUser.role));
    listEl.innerHTML = msgs.map(function (m) {
      var mine = myId > 0 && Number(m.sender_id) === myId;
      var dept = normalizeRole(m.sender_role || 'operations');
      var timeLabel = String(m.created_at || '').replace('T', ' ').slice(11, 16) || 'Now';
      var isDeleted = Number(m.is_deleted || 0) === 1;
      var isEdited = !isDeleted && Number(m.is_edited || 0) === 1;
      var isEditing = !isDeleted && staffEditingMsgId && m.id && String(staffEditingMsgId) === String(m.id);
      var canEdit = mine && !isDeleted && !!m.id && !m._pending;
      var canDelete = (mine || canModerate) && !isDeleted && !!m.id && !m._pending;

      var quoteHtml = (!isDeleted && (m.reply_sender_name || m.reply_message))
        ? '<div class="wa-msg-quote"><strong>' + site.escapeHtml(m.reply_sender_name || 'Staff') + ':</strong> ' + site.escapeHtml(String(m.reply_message || '').slice(0, 90)) + '</div>'
        : '';
      var refHtml = (!isDeleted && m.reference_code)
        ? '<div class="wa-msg-ref">Ref: ' + site.escapeHtml(m.reference_code) + '</div>'
        : '';
      var imgUrl = (!isDeleted && m.attachment_url) ? site.assetUrl(m.attachment_url) : '';
      var imgHtml = imgUrl
        ? '<img src="' + site.escapeHtml(imgUrl) + '" alt="Chat attachment" class="wa-msg-img" referrerpolicy="no-referrer" />'
        : '';

      var bodyHtml = '';
      if (isDeleted) {
        bodyHtml = '<div class="wa-msg-deleted">This message was deleted</div>';
      } else if (isEditing) {
        bodyHtml =
          '<form class="wa-inline-edit-form staff-inline-edit-form" data-id="' + site.escapeHtml(m.id) + '">' +
            '<input type="text" class="wa-inline-edit-input" maxlength="2000" required value="' + site.escapeHtml(m.message || '') + '" />' +
            '<div class="wa-inline-edit-controls">' +
              '<button type="button" class="btn btn-outline btn-sm staff-edit-cancel-btn">Cancel</button>' +
              '<button type="submit" class="btn btn-primary btn-sm">Save</button>' +
            '</div>' +
          '</form>';
      } else {
        bodyHtml = (m.message ? '<div>' + site.escapeHtml(m.message) + '</div>' : '');
      }

      var badgeHtml = isDeleted
        ? '<span class="wa-modified-badge">Modified · Deleted</span>'
        : (isEdited ? '<span class="wa-modified-badge">Modified · Edited</span>' : '');

      var actionsHtml =
        '<div class="wa-msg-actions">' +
          (!isDeleted && m.id && !m._pending ? '<button type="button" class="wa-reply-trigger staff-chat-reply-btn" data-id="' + site.escapeHtml(m.id) + '">Reply</button>' : '') +
          (canEdit && !isEditing ? '<button type="button" class="wa-msg-action-btn staff-chat-edit-btn" data-id="' + site.escapeHtml(m.id) + '">Edit</button>' : '') +
          (canDelete && !isEditing ? '<button type="button" class="wa-msg-action-btn is-danger staff-chat-delete-btn" data-id="' + site.escapeHtml(m.id) + '">Delete</button>' : '') +
        '</div>';

      return (
        '<div class="wa-msg-row ' + (mine ? 'mine' : '') + '">' +
          '<div class="wa-msg-bubble">' +
            '<div class="wa-msg-sender">' +
              '<span>' + site.escapeHtml(mine ? 'You' : (m.sender_name || 'Staff')) + '</span>' +
              '<span class="role-tag role-' + site.escapeHtml(dept) + '" style="font-size:0.64rem;padding:1px 5px;">' + site.escapeHtml(formatDeptLabel(dept)) + '</span>' +
              badgeHtml +
            '</div>' +
            quoteHtml +
            refHtml +
            bodyHtml +
            imgHtml +
            '<div class="wa-msg-footer">' +
              actionsHtml +
              '<span class="font-mono-num">' + site.escapeHtml(timeLabel) + (m._pending ? ' · Sending' : '') + '</span>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    listEl.querySelectorAll('.staff-chat-reply-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mid = btn.getAttribute('data-id');
        var found = (staffChatMessagesByChannel[ch] || []).find(function (x) { return String(x.id) === String(mid); });
        if (found) {
          setStaffReplyTarget(found);
          var ci = document.getElementById('staffChatInput');
          if (ci) ci.focus();
        }
      });
    });

    listEl.querySelectorAll('.staff-chat-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        staffEditingMsgId = btn.getAttribute('data-id');
        renderStaffGroupMessages(ch);
        var inp = listEl.querySelector('.staff-inline-edit-form[data-id="' + staffEditingMsgId + '"] .wa-inline-edit-input');
        if (inp) {
          inp.focus();
          try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_e) {}
        }
      });
    });

    listEl.querySelectorAll('.staff-edit-cancel-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        staffEditingMsgId = null;
        renderStaffGroupMessages(ch);
      });
    });

    listEl.querySelectorAll('.staff-inline-edit-form').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var mid = form.getAttribute('data-id');
        var inp = form.querySelector('.wa-inline-edit-input');
        var nextText = inp ? inp.value.trim() : '';
        if (!nextText) return;
        var saveBtn = form.querySelector('button[type="submit"]');
        if (saveBtn) saveBtn.disabled = true;
        apiFetch('/api/staff/group-chat/' + encodeURIComponent(mid), {
          method: 'PUT',
          body: JSON.stringify({ message: nextText })
        })
          .then(function (res) {
            staffEditingMsgId = null;
            if (res && res.message) upsertStaffGroupMessage(ch, res.message);
            renderStaffGroupMessages(ch);
          })
          .catch(function (err) {
            if (saveBtn) saveBtn.disabled = false;
            showToast((err && err.message) || 'Could not update message.', true);
          });
      });
    });

    listEl.querySelectorAll('.staff-chat-delete-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!btn.dataset.confirmed) {
          btn.dataset.confirmed = '1';
          btn.textContent = 'Confirm?';
          btn.classList.add('is-confirm');
          return;
        }
        var mid = btn.getAttribute('data-id');
        btn.disabled = true;
        btn.textContent = 'Deleting...';
        apiFetch('/api/staff/group-chat/' + encodeURIComponent(mid), { method: 'DELETE' })
          .then(function (res) {
            if (res && res.message) upsertStaffGroupMessage(ch, res.message);
            renderStaffGroupMessages(ch);
          })
          .catch(function (err) {
            btn.disabled = false;
            delete btn.dataset.confirmed;
            btn.textContent = 'Delete';
            btn.classList.remove('is-confirm');
            showToast((err && err.message) || 'Could not delete message.', true);
          });
      });
    });

    if (!staffEditingMsgId) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  }

  function upsertStaffGroupMessage(channel, msg) {
    var ch = channel || 'general';
    if (!staffChatMessagesByChannel[ch]) staffChatMessagesByChannel[ch] = [];
    var arr = staffChatMessagesByChannel[ch];
    var cid = String(msg.client_msg_id || '').trim();
    var idx = arr.findIndex(function (x) {
      if (msg.id && x.id && String(x.id) === String(msg.id)) return true;
      if (cid && x.client_msg_id && String(x.client_msg_id) === cid && Number(x.sender_id) === Number(msg.sender_id)) return true;
      return false;
    });
    if (idx !== -1) arr[idx] = msg;
    else arr.push(msg);
  }

  function loadStaffGroupChat(channel) {
    var ch = channel || activeStaffChannel || 'general';
    if (!getToken() || !state.staffUser) return Promise.resolve();
    if (!isStaffChannelAllowed(state.staffUser.role, ch)) {
      ch = 'general';
      activeStaffChannel = 'general';
    }
    return apiFetch('/api/staff/group-chat?channel=' + encodeURIComponent(ch))
      .then(function (data) {
        if (!data) return;
        staffChatMessagesByChannel[ch] = Array.isArray(data.messages) ? data.messages : [];
        if (Array.isArray(data.onlineUsers)) {
          state.onlineStaffUsers = data.onlineUsers;
          renderStaffOnlineList();
        }
        if (ch === activeStaffChannel) {
          renderStaffGroupMessages(ch);
        }
      })
      .catch(function () {});
  }

  function sendStaffTypingFrame(isTyping) {
    if (!staffWs || staffWs.readyState !== 1) return;
    try {
      staffWs.send(JSON.stringify({
        type: 'staff:chat:typing',
        channel: activeStaffChannel,
        isTyping: !!isTyping
      }));
    } catch (_e) {}
  }

  /* --- MD / Admin Client Support Live Chat Inbox --- */
  function renderClientChatThreadsList() {
    var listEl = document.getElementById('clientChatThreadsList');
    if (!listEl) return;
    var q = ((document.getElementById('clientChatSearchInput') || {}).value || '').trim().toLowerCase();
    var filtered = (adminClientThreads || []).filter(function (t) {
      return !q ||
        String(t.member_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.member_phone || '').toLowerCase().indexOf(q) !== -1;
    });
    listEl.innerHTML = filtered.length
      ? filtered.map(function (t) {
          var active = activeClientChatMemberId && Number(activeClientChatMemberId) === Number(t.member_id);
          var unread = Number(t.unread_count || 0);
          var preview = t.last_message
            ? ((t.last_sender_type === 'admin' ? 'Admin: ' : '') + t.last_message)
            : (t.member_phone || 'No messages yet');
          return (
            '<button type="button" class="wa-thread-btn' + (active ? ' active' : '') + '" data-member-id="' + site.escapeHtml(t.member_id) + '">' +
              '<div class="wa-thread-meta">' +
                '<div class="wa-thread-title"><span>' + site.escapeHtml(t.member_name || 'Client') + '</span></div>' +
                '<div class="wa-thread-preview">' + site.escapeHtml(preview) + '</div>' +
              '</div>' +
              '<span class="wa-unread-count' + (unread > 0 ? '' : ' is-zero') + '">' + unread + '</span>' +
            '</button>'
          );
        }).join('')
      : '<div style="padding:12px;font-size:0.82rem;color:var(--text-muted);">No matching clients found.</div>';

    listEl.querySelectorAll('.wa-thread-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mid = Number(btn.getAttribute('data-member-id'));
        if (mid) openClientChatThread(mid);
      });
    });
  }

  function renderAdminClientMessages() {
    var box = document.getElementById('adminClientChatMessages');
    if (!box) return;
    if (!activeClientChatMemberId) {
      box.innerHTML =
        '<div class="panel-card" style="margin:auto;max-width:440px;text-align:center;">' +
          '<h3 style="margin-bottom:6px;">Client Live Support Inbox</h3>' +
          '<p style="font-size:0.86rem;color:var(--text-muted);margin:0;">Select a client on the left to view conversation history and reply in real time. Available to Operations and MD / Board Admin (client balances hidden for Operations).</p>' +
        '</div>';
      return;
    }
    if (!activeClientChatMessages.length) {
      box.innerHTML =
        '<div class="panel-card" style="margin:auto;max-width:440px;text-align:center;">' +
          '<h3 style="margin-bottom:6px;">Start Direct Conversation</h3>' +
          '<p style="font-size:0.86rem;color:var(--text-muted);margin:0;">Send a direct real-time message or 1-to-1 reminder to this client.</p>' +
        '</div>';
      return;
    }
    var canModerate = !!(state.staffUser && isMdAdmin(state.staffUser.role));
    var myStaffRoleNorm = state.staffUser ? normalizeRole(state.staffUser.role) : '';
    var canReplyAsStaff = canAccessClientChat(myStaffRoleNorm);
    var visibleMessages = activeClientChatMessages.filter(function (m) {
      return Number(m && m.is_deleted ? 1 : 0) !== 1;
    });
    if (!visibleMessages.length) {
      box.innerHTML =
        '<div class="panel-card" style="margin:auto;max-width:440px;text-align:center;">' +
          '<h3 style="margin-bottom:6px;">Start Direct Conversation</h3>' +
          '<p style="font-size:0.86rem;color:var(--text-muted);margin:0;">Send a direct real-time message or 1-to-1 reminder to this client.</p>' +
        '</div>';
      return;
    }
    box.innerHTML = visibleMessages.map(function (m) {
      var mine = String(m.sender_type || '').toLowerCase() === 'admin';
      var senderLabel = mine ? (m.sender_name || 'SHIMOGY Staff') : (m.member_name || m.sender_name || 'Client');
      var timeLabel = formatClock12Hr(m.created_at);
      var isEdited = Number(m.is_edited || 0) === 1;
      var isEditing = adminClientEditingMsgId && m.id && String(adminClientEditingMsgId) === String(m.id);
      var canEdit = mine && canReplyAsStaff && !!m.id && !m._pending;
      var canDelete = (mine || canModerate) && canReplyAsStaff && !!m.id && !m._pending;
      var receipt = mine ? (Number(m.is_read_by_member) ? ' · Read' : (m._pending ? ' · Sending' : ' · Sent')) : '';

      var bodyHtml = '';
      if (isEditing) {
        bodyHtml =
          '<form class="wa-inline-edit-form admin-client-inline-edit-form" data-id="' + site.escapeHtml(m.id) + '">' +
            '<input type="text" class="wa-inline-edit-input" maxlength="2000" required value="' + site.escapeHtml(m.message || '') + '" />' +
            '<div class="wa-inline-edit-controls">' +
              '<button type="button" class="btn btn-outline btn-sm admin-client-edit-cancel-btn">Cancel</button>' +
              '<button type="submit" class="btn btn-primary btn-sm">Save</button>' +
            '</div>' +
          '</form>';
      } else {
        bodyHtml = '<div>' + site.escapeHtml(m.message || '') + '</div>';
      }

      var badgeHtml = isEdited ? '<span class="wa-modified-badge">Edited</span>' : '';
      var hasEmbeddedRole = mine && String(senderLabel).indexOf('·') !== -1;

      var actionsHtml = (canEdit || canDelete) && !isEditing
        ? '<div class="wa-msg-actions">' +
            (canEdit ? '<button type="button" class="wa-msg-action-btn admin-client-edit-btn" data-id="' + site.escapeHtml(m.id) + '">Edit</button>' : '') +
            (canDelete ? '<button type="button" class="wa-msg-action-btn is-danger admin-client-delete-btn" data-id="' + site.escapeHtml(m.id) + '">Delete</button>' : '') +
          '</div>'
        : '';

      return (
        '<div class="wa-msg-row ' + (mine ? 'mine' : '') + '">' +
          '<div class="wa-msg-bubble">' +
            '<div class="wa-msg-sender">' +
              '<span>' + site.escapeHtml(senderLabel) + '</span>' +
              (hasEmbeddedRole ? '' : '<span class="role-tag ' + (mine ? 'role-md_board' : 'status-active') + '" style="font-size:0.62rem;padding:1px 5px;">' + (mine ? site.escapeHtml(formatDeptLabel(myStaffRoleNorm)) : 'Client') + '</span>') +
              badgeHtml +
            '</div>' +
            bodyHtml +
            '<div class="wa-msg-footer">' +
              actionsHtml +
              '<span class="font-mono-num">' + site.escapeHtml(timeLabel) + site.escapeHtml(receipt) + '</span>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    box.querySelectorAll('.admin-client-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        adminClientEditingMsgId = btn.getAttribute('data-id');
        renderAdminClientMessages();
        var inp = box.querySelector('.admin-client-inline-edit-form[data-id="' + adminClientEditingMsgId + '"] .wa-inline-edit-input');
        if (inp) {
          inp.focus();
          try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_e) {}
        }
      });
    });

    box.querySelectorAll('.admin-client-edit-cancel-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        adminClientEditingMsgId = null;
        renderAdminClientMessages();
      });
    });

    box.querySelectorAll('.admin-client-inline-edit-form').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!activeClientChatMemberId) return;
        var mid = form.getAttribute('data-id');
        var inp = form.querySelector('.wa-inline-edit-input');
        var nextText = inp ? inp.value.trim() : '';
        if (!nextText) return;
        var saveBtn = form.querySelector('button[type="submit"]');
        if (saveBtn) saveBtn.disabled = true;
        apiFetch('/api/staff/client-chat/' + encodeURIComponent(activeClientChatMemberId) + '/' + encodeURIComponent(mid), {
          method: 'PUT',
          body: JSON.stringify({ message: nextText })
        })
          .then(function (res) {
            adminClientEditingMsgId = null;
            if (res && res.message) upsertAdminClientMessage(res.message);
            renderAdminClientMessages();
            loadClientChatThreads();
          })
          .catch(function (err) {
            if (saveBtn) saveBtn.disabled = false;
            showToast((err && err.message) || 'Could not update message.', true);
          });
      });
    });

    box.querySelectorAll('.admin-client-delete-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!activeClientChatMemberId) return;
        if (!btn.dataset.confirmed) {
          btn.dataset.confirmed = '1';
          btn.textContent = 'Confirm?';
          btn.classList.add('is-confirm');
          return;
        }
        var mid = btn.getAttribute('data-id');
        btn.disabled = true;
        btn.textContent = 'Deleting...';
        apiFetch('/api/staff/client-chat/' + encodeURIComponent(activeClientChatMemberId) + '/' + encodeURIComponent(mid), {
          method: 'DELETE'
        })
          .then(function () {
            activeClientChatMessages = activeClientChatMessages.filter(function (x) {
              return String(x.id) !== String(mid);
            });
            renderAdminClientMessages();
            loadClientChatThreads();
          })
          .catch(function (err) {
            btn.disabled = false;
            delete btn.dataset.confirmed;
            btn.textContent = 'Delete';
            btn.classList.remove('is-confirm');
            showToast((err && err.message) || 'Could not delete message.', true);
          });
      });
    });

    if (!adminClientEditingMsgId) {
      box.scrollTop = box.scrollHeight;
    }
  }

  function upsertAdminClientMessage(msg) {
    if (!msg) return;
    var cid = String(msg.client_msg_id || '').trim();
    var idx = activeClientChatMessages.findIndex(function (x) {
      if (msg.id && x.id && String(x.id) === String(msg.id)) return true;
      if (cid && x.client_msg_id && String(x.client_msg_id) === cid) return true;
      return false;
    });
    if (idx !== -1) activeClientChatMessages[idx] = msg;
    else activeClientChatMessages.push(msg);
  }

  function loadClientChatThreads() {
    if (!state.staffUser || !canAccessClientChat(state.staffUser.role) || !getToken()) return Promise.resolve();
    return apiFetch('/api/staff/client-chat')
      .then(function (data) {
        if (!data) return;
        adminClientThreads = Array.isArray(data.threads) ? data.threads : [];
        updateClientInboxBadge(Number(data.totalUnread || 0));
        renderClientChatThreadsList();
      })
      .catch(function () {});
  }

  function openClientChatThread(memberId) {
    if (!state.staffUser || !canAccessClientChat(state.staffUser.role)) return Promise.resolve();
    activeClientChatMemberId = Number(memberId);
    renderClientChatThreadsList();
    var inp = document.getElementById('adminClientChatInput');
    var sendBtn = document.getElementById('adminClientChatSendBtn');
    if (inp) {
      inp.disabled = false;
      inp.placeholder = 'Write a direct reply to client...';
    }
    if (sendBtn) sendBtn.disabled = false;

    return apiFetch('/api/staff/client-chat/' + encodeURIComponent(memberId))
      .then(function (data) {
        if (!data) return;
        var mem = data.member || {};
        var titleEl = document.getElementById('adminClientChatTitle');
        var metaEl = document.getElementById('adminClientChatMeta');
        var hideBal = !!(data.balance_hidden || (!isMdAdmin(state.staffUser.role) && normalizeRole(state.staffUser.role) === 'operations'));
        if (titleEl) titleEl.textContent = mem.name || 'Client Conversation';
        if (metaEl) {
          metaEl.textContent = hideBal
            ? ('Phone: ' + (mem.phone || '--') + ' · Balance Hidden (Operations)')
            : ('Phone: ' + (mem.phone || '--') + ' · Balance: ' + site.formatUGX(mem.balance || 0));
        }
        activeClientChatMessages = Array.isArray(data.messages) ? data.messages : [];
        renderAdminClientMessages();

        var hasUnread = activeClientChatMessages.some(function (m) {
          return String(m.sender_type) === 'member' && !Number(m.is_read_by_admin);
        });
        if (hasUnread) {
          apiFetch('/api/staff/client-chat/' + encodeURIComponent(memberId) + '/read', {
            method: 'POST',
            body: JSON.stringify({})
          }).then(function () {
            var th = adminClientThreads.find(function (t) { return Number(t.member_id) === Number(memberId); });
            if (th) {
              updateClientInboxBadge(Math.max(0, state.clientChatUnreadCount - Number(th.unread_count || 0)));
              th.unread_count = 0;
              renderClientChatThreadsList();
            }
          }).catch(function () {});
        }
        if (inp) inp.focus();
      })
      .catch(function (err) {
        showToast((err && err.message) || 'Could not load client thread.', true);
      });
  }

  function sendAdminClientTypingFrame(isTyping) {
    if (!staffWs || staffWs.readyState !== 1 || !activeClientChatMemberId) return;
    try {
      staffWs.send(JSON.stringify({
        type: 'support:chat:typing',
        memberId: activeClientChatMemberId,
        isTyping: !!isTyping
      }));
    } catch (_e) {}
  }

  function disconnectStaffWebSocket() {
    if (staffWsReconnectTimer) {
      clearTimeout(staffWsReconnectTimer);
      staffWsReconnectTimer = null;
    }
    if (staffChatFallbackPoll) {
      clearInterval(staffChatFallbackPoll);
      staffChatFallbackPoll = null;
    }
    if (typeof staffRealtimeUnsub === 'function') {
      try { staffRealtimeUnsub(); } catch (_e) {}
      staffRealtimeUnsub = null;
    }
    staffPollInFlight = false;
    staffWsToken = '';
    if (staffWs) {
      try {
        staffWs.onclose = null;
        staffWs.onerror = null;
        staffWs.onmessage = null;
        staffWs.close();
      } catch (_e) {}
      staffWs = null;
    }
  }

  function startStaffFallbackPoll() {
    if (staffChatFallbackPoll) return;
    staffChatFallbackPoll = setInterval(function () {
      if (document.visibilityState !== 'visible' || !getToken() || !state.staffUser || staffPollInFlight) return;
      if (staffEditingMsgId || adminClientEditingMsgId) return;
      if (isTabVisible('tab-staff-chat')) {
        staffPollInFlight = true;
        Promise.resolve(loadStaffGroupChat(activeStaffChannel)).finally(function () { staffPollInFlight = false; });
      } else if (isTabVisible('tab-client-chat') && canAccessClientChat(state.staffUser.role)) {
        staffPollInFlight = true;
        Promise.all([
          loadClientChatThreads(),
          activeClientChatMemberId ? openClientChatThread(activeClientChatMemberId) : Promise.resolve()
        ]).finally(function () { staffPollInFlight = false; });
      }
    }, 6000);
  }

  function connectStaffWebSocket() {
    var token = getToken();
    if (!token || token.indexOf('cloud_') === 0 || window.location.protocol === 'file:' || window.__SHIMOGY_STATIC_HOST) {
      if (window.__SHIMOGY_STATIC_HOST && window.ShimogySupabase && typeof window.ShimogySupabase.subscribeRealtime === 'function') {
        if (typeof staffRealtimeUnsub === 'function') {
          try { staffRealtimeUnsub(); } catch (_e) {}
          staffRealtimeUnsub = null;
        }
        staffRealtimeUnsub = window.ShimogySupabase.subscribeRealtime(
          token,
          ['staff_group_messages', 'client_support_messages'],
          function (evt) {
            if (!getToken() || !state.staffUser) return;
            var tbl = evt && evt.table ? String(evt.table) : '';
            if (tbl === 'staff_group_messages') {
              if (!staffEditingMsgId) loadStaffGroupChat(activeStaffChannel);
            } else if (tbl === 'client_support_messages' && canAccessClientChat(state.staffUser.role)) {
              loadClientChatThreads();
              if (activeClientChatMemberId && !adminClientEditingMsgId) openClientChatThread(activeClientChatMemberId);
            }
          }
        );
      }
      startStaffFallbackPoll();
      return;
    }
    if (typeof window.WebSocket !== 'function') {
      startStaffFallbackPoll();
      return;
    }
    if (staffWs && staffWsToken === token && (staffWs.readyState === 0 || staffWs.readyState === 1)) {
      return;
    }
    disconnectStaffWebSocket();
    staffWsToken = token;
    var proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    var wsUrl = proto + window.location.host + '/ws?token=' + encodeURIComponent(token);
    try {
      var sock = new window.WebSocket(wsUrl);
      staffWs = sock;
      sock.onopen = function () {
        staffWsAttempts = 0;
        staffWsEverOpened = true;
      };
      sock.onmessage = function (ev) {
        var data = null;
        try { data = JSON.parse(ev.data); } catch (_e) { return; }
        if (!data || !data.type) return;

        if (data.type === 'ws:ready' || data.type === 'staff:presence') {
          if (data.type === 'ws:ready') {
            staffWsAttempts = 0;
            staffWsEverOpened = true;
          }
          if (Array.isArray(data.onlineUsers)) {
            state.onlineStaffUsers = data.onlineUsers;
            renderStaffOnlineList();
          }
          return;
        }

        if ((data.type === 'staff:chat:message' || data.type === 'staff:chat:updated' || data.type === 'staff:chat:deleted') && data.message) {
          var ch = data.channel || data.message.channel || 'general';
          if (state.staffUser && !isStaffChannelAllowed(state.staffUser.role, ch)) return;
          upsertStaffGroupMessage(ch, data.message);
          if (ch === activeStaffChannel && isTabVisible('tab-staff-chat')) {
            renderStaffGroupMessages(ch);
            var tipEl = document.getElementById('staffChatTypingIndicator');
            if (tipEl) tipEl.textContent = '';
          } else if (data.type === 'staff:chat:message') {
            var myId = state.staffUser ? Number(state.staffUser.id) : -1;
            if (Number(data.message.sender_id) !== myId) {
              staffChatUnreadByChannel[ch] = Number(staffChatUnreadByChannel[ch] || 0) + 1;
              updateStaffChatBadges();
            }
          }
          return;
        }

        if (data.type === 'staff:chat:typing') {
          if (data.channel === activeStaffChannel && isTabVisible('tab-staff-chat')) {
            var tel = document.getElementById('staffChatTypingIndicator');
            if (tel) {
              if (data.isTyping) {
                tel.textContent = (data.name || 'Staff') + ' (' + formatDeptLabel(data.dept || 'operations') + ') is typing...';
                if (staffRemoteTypingTimer) clearTimeout(staffRemoteTypingTimer);
                staffRemoteTypingTimer = setTimeout(function () {
                  var el2 = document.getElementById('staffChatTypingIndicator');
                  if (el2) el2.textContent = '';
                }, 3500);
              } else {
                tel.textContent = '';
              }
            }
          }
          return;
        }

        if (data.type === 'board_room:new') {
          refreshBoardRoom();
          return;
        }

        if ((data.type === 'support:chat:message' || data.type === 'support:chat:updated' || data.type === 'support:chat:deleted') && state.staffUser && canAccessClientChat(state.staffUser.role)) {
          var mid = Number(data.memberId || (data.message && data.message.member_id));
          if (activeClientChatMemberId && mid === Number(activeClientChatMemberId)) {
            if (data.type === 'support:chat:deleted') {
              var delId = String((data.message && data.message.id) || data.messageId || '');
              activeClientChatMessages = activeClientChatMessages.filter(function (x) {
                return String(x.id) !== delId;
              });
            } else if (data.message) {
              upsertAdminClientMessage(data.message);
            }
            if (isTabVisible('tab-client-chat')) {
              renderAdminClientMessages();
              if (data.type === 'support:chat:message' && data.message && String(data.message.sender_type) === 'member') {
                apiFetch('/api/staff/client-chat/' + encodeURIComponent(mid) + '/read', {
                  method: 'POST',
                  body: JSON.stringify({})
                }).catch(function () {});
              }
            }
          }
          loadClientChatThreads();
          return;
        }

        if (data.type === 'support:chat:typing' && data.senderType === 'member' && state.staffUser && canAccessClientChat(state.staffUser.role)) {
          if (activeClientChatMemberId && Number(data.memberId) === Number(activeClientChatMemberId) && isTabVisible('tab-client-chat')) {
            var acTel = document.getElementById('adminClientChatTyping');
            if (acTel) {
              if (data.isTyping) {
                acTel.textContent = (data.name || 'Client') + ' is typing...';
                if (adminClientRemoteTypingTimer) clearTimeout(adminClientRemoteTypingTimer);
                adminClientRemoteTypingTimer = setTimeout(function () {
                  var e2 = document.getElementById('adminClientChatTyping');
                  if (e2) e2.textContent = '';
                }, 3500);
              } else {
                acTel.textContent = '';
              }
            }
          }
          return;
        }

        if (data.type === 'support:chat:read' && data.by === 'member' && state.staffUser && canAccessClientChat(state.staffUser.role)) {
          if (activeClientChatMemberId && Number(data.memberId) === Number(activeClientChatMemberId)) {
            activeClientChatMessages.forEach(function (m) {
              if (String(m.sender_type) === 'admin') m.is_read_by_member = 1;
            });
            renderAdminClientMessages();
          }
        }
      };
      sock.onclose = function () {
        if (staffWs === sock) staffWs = null;
        if (!getToken() || window.__SHIMOGY_STATIC_HOST) {
          startStaffFallbackPoll();
          return;
        }
        staffWsAttempts += 1;
        if (!staffWsEverOpened && staffWsAttempts >= 2) {
          startStaffFallbackPoll();
          return;
        }
        var waitMs = Math.min(15000, 2000 * staffWsAttempts);
        staffWsReconnectTimer = setTimeout(connectStaffWebSocket, waitMs);
      };
      sock.onerror = function () {};
    } catch (_e) {
      startStaffFallbackPoll();
    }
  }

  function bindRealTimeChatEvents() {
    document.querySelectorAll('#staffChatChannelsList .wa-channel-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ch = btn.getAttribute('data-channel') || 'general';
        if (state.staffUser && !isStaffChannelAllowed(state.staffUser.role, ch)) {
          showToast('Access restricted to your own department channel and #general.', true);
          return;
        }
        activeStaffChannel = ch;
        staffChatUnreadByChannel[ch] = 0;
        updateStaffChatBadges();
        document.querySelectorAll('#staffChatChannelsList .wa-channel-btn').forEach(function (b) {
          b.classList.toggle('active', b === btn);
        });
        setStaffReplyTarget(null);
        renderStaffGroupMessages(ch);
        loadStaffGroupChat(ch);
      });
    });

    var chSearch = document.getElementById('staffChatChannelSearch');
    if (chSearch) {
      chSearch.addEventListener('input', function () {
        var q = chSearch.value.trim().toLowerCase();
        document.querySelectorAll('#staffChatChannelsList .wa-channel-btn').forEach(function (btn) {
          var ch = btn.getAttribute('data-channel') || '';
          if (state.staffUser && !isStaffChannelAllowed(state.staffUser.role, ch)) {
            btn.style.display = 'none';
            return;
          }
          btn.style.display = !q || btn.textContent.toLowerCase().indexOf(q) !== -1 ? '' : 'none';
        });
      });
    }

    var staffChatRefreshBtn = document.getElementById('staffChatRefreshBtn');
    if (staffChatRefreshBtn) {
      staffChatRefreshBtn.addEventListener('click', function () { loadStaffGroupChat(activeStaffChannel); });
    }

    var cancelReplyBtn = document.getElementById('staffChatCancelReplyBtn');
    if (cancelReplyBtn) {
      cancelReplyBtn.addEventListener('click', function () { setStaffReplyTarget(null); });
    }

    var imgInput = document.getElementById('staffChatImageInput');
    var attachBadge = document.getElementById('staffChatAttachmentBadge');
    var attachName = document.getElementById('staffChatAttachmentName');
    var clearAttachBtn = document.getElementById('staffChatClearAttachBtn');

    if (clearAttachBtn) {
      clearAttachBtn.addEventListener('click', function () {
        staffChatPendingAttachUrl = '';
        if (attachBadge) attachBadge.style.display = 'none';
        if (imgInput) imgInput.value = '';
      });
    }

    if (imgInput) {
      imgInput.addEventListener('change', function () {
        var file = imgInput.files && imgInput.files[0];
        if (!file) return;
        if (file.size > 3 * 1024 * 1024) {
          showToast('Image too large: Maximum upload size is 3 MB per file.', true);
          imgInput.value = '';
          return;
        }
        if (attachBadge) attachBadge.style.display = 'inline-flex';
        if (attachName) attachName.textContent = 'Uploading...';
        var reader = new FileReader();
        reader.onload = function () {
          compressImageDataUrl(reader.result, 900, 0.74, function (finalDataUrl) {
            apiFetch('/api/admin/upload', {
              method: 'POST',
              body: JSON.stringify({ filename: file.name, dataUrl: finalDataUrl })
            })
              .then(function (res) {
                staffChatPendingAttachUrl = res.url || '';
                if (attachName) attachName.textContent = file.name.slice(0, 24);
              })
              .catch(function (err) {
                staffChatPendingAttachUrl = '';
                if (attachBadge) attachBadge.style.display = 'none';
                showToast('Image upload failed: ' + err.message, true);
              })
              .finally(function () {
                imgInput.value = '';
              });
          });
        };
        reader.readAsDataURL(file);
      });
    }

    var scInput = document.getElementById('staffChatInput');
    if (scInput) {
      scInput.addEventListener('input', function () {
        if (!staffTypingSent) {
          staffTypingSent = true;
          sendStaffTypingFrame(true);
        }
        if (staffTypingIdleTimer) clearTimeout(staffTypingIdleTimer);
        staffTypingIdleTimer = setTimeout(function () {
          staffTypingSent = false;
          sendStaffTypingFrame(false);
        }, 2200);
      });
    }

    var scForm = document.getElementById('staffChatForm');
    if (scForm) {
      scForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!state.staffUser) return;
        var msgText = scInput ? scInput.value.trim() : '';
        var refEl = document.getElementById('staffChatRefInput');
        var refCode = refEl ? refEl.value.trim() : '';
        var attachUrl = staffChatPendingAttachUrl;
        if (!msgText && !attachUrl) return;

        var ch = activeStaffChannel || 'general';
        var replyTarget = staffChatReplyTarget;
        var clientMsgId = 'sgc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

        if (scInput) scInput.value = '';
        if (refEl) refEl.value = '';
        staffChatPendingAttachUrl = '';
        if (attachBadge) attachBadge.style.display = 'none';
        setStaffReplyTarget(null);
        if (staffTypingIdleTimer) clearTimeout(staffTypingIdleTimer);
        staffTypingSent = false;
        sendStaffTypingFrame(false);

        upsertStaffGroupMessage(ch, {
          client_msg_id: clientMsgId,
          channel: ch,
          sender_id: Number(state.staffUser.id),
          sender_name: state.staffUser.name || 'You',
          sender_role: normalizeRole(state.staffUser.role),
          message: msgText,
          reference_code: refCode,
          attachment_url: attachUrl,
          reply_sender_name: replyTarget ? replyTarget.sender_name : '',
          reply_message: replyTarget ? replyTarget.message : '',
          _pending: true,
          created_at: new Date().toISOString()
        });
        renderStaffGroupMessages(ch);

        apiFetch('/api/staff/group-chat', {
          method: 'POST',
          body: JSON.stringify({
            channel: ch,
            message: msgText,
            reference_code: refCode,
            attachment_url: attachUrl,
            reply_to_id: replyTarget ? replyTarget.id : null,
            client_msg_id: clientMsgId
          })
        })
          .then(function (res) {
            if (res && res.message) {
              upsertStaffGroupMessage(ch, res.message);
              renderStaffGroupMessages(ch);
            }
          })
          .catch(function (err) {
            staffChatMessagesByChannel[ch] = (staffChatMessagesByChannel[ch] || []).filter(function (x) {
              return x.client_msg_id !== clientMsgId;
            });
            renderStaffGroupMessages(ch);
            if (scInput && !scInput.value) scInput.value = msgText;
            showToast((err && err.message) || 'Could not send group chat message.', true);
          });
      });
    }

    var clientSearch = document.getElementById('clientChatSearchInput');
    if (clientSearch) clientSearch.addEventListener('input', renderClientChatThreadsList);

    var adminClientRefreshBtn = document.getElementById('adminClientChatRefreshBtn');
    if (adminClientRefreshBtn) {
      adminClientRefreshBtn.addEventListener('click', function () {
        loadClientChatThreads().then(function () {
          if (activeClientChatMemberId) openClientChatThread(activeClientChatMemberId);
        });
      });
    }

    var acInput = document.getElementById('adminClientChatInput');
    if (acInput) {
      acInput.addEventListener('input', function () {
        if (!adminClientTypingSent) {
          adminClientTypingSent = true;
          sendAdminClientTypingFrame(true);
        }
        if (adminClientTypingIdleTimer) clearTimeout(adminClientTypingIdleTimer);
        adminClientTypingIdleTimer = setTimeout(function () {
          adminClientTypingSent = false;
          sendAdminClientTypingFrame(false);
        }, 2200);
      });
    }

    var acForm = document.getElementById('adminClientChatForm');
    if (acForm) {
      acForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!activeClientChatMemberId || !state.staffUser || !canAccessClientChat(state.staffUser.role)) return;
        var text = acInput ? acInput.value.trim() : '';
        if (!text) return;
        var memberId = activeClientChatMemberId;
        var clientMsgId = 'adm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        if (acInput) acInput.value = '';
        if (adminClientTypingIdleTimer) clearTimeout(adminClientTypingIdleTimer);
        adminClientTypingSent = false;
        sendAdminClientTypingFrame(false);

        upsertAdminClientMessage({
          client_msg_id: clientMsgId,
          member_id: memberId,
          sender_type: 'admin',
          sender_name: state.staffUser.name || 'SHIMOGY Admin',
          message: text,
          is_read_by_member: 0,
          _pending: true,
          created_at: new Date().toISOString()
        });
        renderAdminClientMessages();

        apiFetch('/api/staff/client-chat/' + encodeURIComponent(memberId), {
          method: 'POST',
          body: JSON.stringify({ message: text, client_msg_id: clientMsgId })
        })
          .then(function (res) {
            if (res && res.message) {
              upsertAdminClientMessage(res.message);
              renderAdminClientMessages();
              loadClientChatThreads();
            }
          })
          .catch(function (err) {
            activeClientChatMessages = activeClientChatMessages.filter(function (x) {
              return x.client_msg_id !== clientMsgId;
            });
            renderAdminClientMessages();
            if (acInput && !acInput.value) acInput.value = text;
            showToast((err && err.message) || 'Could not send reply to client.', true);
          });
      });
    }
  }

  // --- Security & Duplicate Alerts + MD Financial Status & Reconciliation ---
  var securityAlertsCache = [];
  var mdFinanceCache = null;

  function refreshSecurityAlertsBadgeSilent() {
    if (!state.staffUser || !getToken()) return;
    apiFetch('/api/staff/alerts')
      .then(function (data) {
        if (!data || !Array.isArray(data.alerts)) return;
        securityAlertsCache = data.alerts;
        var openCount = data.alerts.filter(function (a) { return String(a.status || '').toUpperCase() === 'OPEN'; }).length;
        var badge = document.getElementById('securityAlertsBadge');
        if (badge) badge.textContent = String(openCount);
      })
      .catch(function () {});
  }

  function renderSecurityAlerts() {
    var tbody = document.getElementById('securityAlertsTableBody');
    if (!tbody) return;
    var filterVal = (document.getElementById('alertsFilterSelect') || {}).value || 'all';
    var filtered = securityAlertsCache.filter(function (a) {
      if (filterVal === 'all') return true;
      if (filterVal === 'OPEN' || filterVal === 'ACKNOWLEDGED') return String(a.status || '').toUpperCase() === filterVal;
      return String(a.scope || '').toLowerCase() === filterVal;
    });
    var openCount = securityAlertsCache.filter(function (a) { return String(a.status || '').toUpperCase() === 'OPEN'; }).length;
    var badge = document.getElementById('securityAlertsBadge');
    if (badge) badge.textContent = String(openCount);

    tbody.innerHTML = filtered.map(function (a) {
      var st = String(a.status || 'OPEN').toUpperCase();
      var sev = String(a.severity || 'HIGH').toUpperCase();
      var sevCls = sev === 'CRITICAL' || sev === 'HIGH' ? 'status-danger' : 'status-pending';
      var tStr = String(a.created_at || '').replace('T', ' ');
      var datePart = tStr.slice(0, 10) || '--';
      var timePart = formatClock12Hr(a.created_at);
      return (
        '<tr>' +
          '<td class="tabular-nums">#' + site.escapeHtml(a.id) + '</td>' +
          '<td><span class="role-tag">' + site.escapeHtml(String(a.scope || 'client').toUpperCase()) + '</span></td>' +
          '<td><strong>' + site.escapeHtml(String(a.alert_type || '--').replace(/_/g, ' ')) + '</strong></td>' +
          '<td><span class="role-tag ' + sevCls + '">' + site.escapeHtml(sev) + '</span></td>' +
          '<td style="max-width:340px;font-size:0.83rem;overflow-wrap:anywhere;">' + site.escapeHtml(a.message || a.details || '--') + '</td>' +
          '<td>' + statusTagHtml(st) + '</td>' +
          '<td class="font-mono-num" style="white-space:nowrap;">' + site.escapeHtml(datePart + ' ' + timePart) + '</td>' +
          '<td>' + (st === 'OPEN'
            ? '<button type="button" class="btn btn-outline btn-sm ack-alert-btn" data-id="' + site.escapeHtml(a.id) + '">Acknowledge</button>'
            : '<span style="font-size:0.78rem;color:var(--text-muted);">By ' + site.escapeHtml(a.acknowledged_by || 'Staff') + '</span>') +
          '</td>' +
        '</tr>'
      );
    }).join('') || '<tr><td colspan="8">No security or duplicate account alerts match this filter.</td></tr>';

    tbody.querySelectorAll('.ack-alert-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        apiFetch('/api/staff/alerts/' + encodeURIComponent(btn.getAttribute('data-id')) + '/ack', {
          method: 'POST',
          body: JSON.stringify({})
        })
          .then(function () {
            showToast('Alert acknowledged.', false);
            loadSecurityAlerts();
          })
          .catch(function (err) {
            btn.disabled = false;
            showToast(err.message, true);
          });
      });
    });
  }

  function loadSecurityAlerts() {
    var tbody = document.getElementById('securityAlertsTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="8">Loading alerts...</td></tr>';
    return apiFetch('/api/staff/alerts')
      .then(function (data) {
        securityAlertsCache = (data && Array.isArray(data.alerts)) ? data.alerts : [];
        renderSecurityAlerts();
      })
      .catch(function (err) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="8">' + site.escapeHtml(err.message || 'Unable to load alerts.') + '</td></tr>';
      });
  }

  function computeDaysCountdownText(dateStr) {
    if (!dateStr) return '--';
    var clean = String(dateStr).slice(0, 10);
    var target = new Date(clean + 'T23:59:59');
    if (isNaN(target.getTime())) return clean;
    var diffMs = target.getTime() - Date.now();
    var days = Math.ceil(diffMs / 86400000);
    if (days > 0) return clean + ' (' + days + 'd left)';
    if (days === 0) return clean + ' (Due today)';
    return clean + ' (' + Math.abs(days) + 'd overdue)';
  }

  function mdFilterSort(rows, dateField, amountField) {
    var fromVal = (document.getElementById('mdFilterDateFrom') || {}).value || '';
    var toVal = (document.getElementById('mdFilterDateTo') || {}).value || '';
    var sortMode = (document.getElementById('mdSortMode') || {}).value || 'date_desc';
    var list = (Array.isArray(rows) ? rows : []).filter(function (r) {
      var d = String(r[dateField] || '').slice(0, 10);
      if (fromVal && d && d < fromVal) return false;
      if (toVal && d && d > toVal) return false;
      return true;
    }).slice();
    list.sort(function (a, b) {
      if (sortMode === 'amount_desc') return Number(b[amountField] || 0) - Number(a[amountField] || 0);
      if (sortMode === 'amount_asc') return Number(a[amountField] || 0) - Number(b[amountField] || 0);
      var da = String(a[dateField] || '');
      var db = String(b[dateField] || '');
      return sortMode === 'date_asc' ? da.localeCompare(db) : db.localeCompare(da);
    });
    return list;
  }

  function renderMdFinancialStatus() {
    var data = mdFinanceCache;
    if (!data) return;
    var t = data.totals || {};
    var det = data.details || {};
    var rec = data.reconciliation || {};
    var sc = data.scenarios || {};
    var setTxt = function (id, val) {
      var el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setTxt('mdTotalSavings', site.formatUGX(t.totalSavings || 0));
    setTxt('mdTotalLoans', site.formatUGX(t.totalLoans || 0));
    setTxt('mdTotalInvestments', site.formatUGX(t.totalInvestments || 0));
    setTxt('mdTotalCycles', site.formatUGX(t.totalCycles || 0));
    setTxt('mdTotalPartnerships', site.formatUGX(t.totalPartnershipsInvested || 0));
    setTxt('mdTotalConsultFees', site.formatUGX(t.totalConsultationFees || 0));

    setTxt('mdReconAssets', site.formatUGX(rec.assetsTotal || 0));
    setTxt('mdReconLiabilities', site.formatUGX(rec.liabilitiesTotal || 0));
    setTxt('mdReconNet', site.formatUGX(rec.netSettlementPosition || 0));
    setTxt('mdReconStatus', rec.status === 'SOLVENT' ? 'Solvent — Full settlement covered' : 'Deficit Watch — Review liquidity & recovery');

    if (sc.best) {
      setTxt('mdScenBest', site.formatUGX(sc.best.projectedNet || 0));
      setTxt('mdScenBestNote', sc.best.loanRecoveryPct + '% loan recovery · ' + sc.best.partnershipReturnPct + '% partnership return');
    }
    if (sc.normal) {
      setTxt('mdScenNormal', site.formatUGX(sc.normal.projectedNet || 0));
      setTxt('mdScenNormalNote', sc.normal.loanRecoveryPct + '% loan recovery · ' + sc.normal.partnershipReturnPct + '% partnership return');
    }
    if (sc.worst) {
      setTxt('mdScenWorst', site.formatUGX(sc.worst.projectedNet || 0));
      setTxt('mdScenWorstNote', sc.worst.loanRecoveryPct + '% loan recovery · ' + sc.worst.partnershipReturnPct + '% partnership return');
    }

    var savBody = document.getElementById('mdSavingsBody');
    if (savBody) {
      var savRows = mdFilterSort(det.savings, 'date', 'amount');
      savBody.innerHTML = savRows.map(function (r) {
        return '<tr>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.account_number || '--') + '</td>' +
          '<td>' + site.escapeHtml(r.member_name || '--') + '</td>' +
          '<td>' + site.escapeHtml(r.type || '--') + '</td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount || 0) + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.date || '--') + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="5">No savings records in this range.</td></tr>';
    }

    var loanBody = document.getElementById('mdLoansBody');
    if (loanBody) {
      var loanRows = mdFilterSort(det.loans, 'date', 'amount');
      loanBody.innerHTML = loanRows.map(function (r) {
        var st = String(r.status || 'pending').toLowerCase();
        var isClosed = st === 'repaid' || st === 'paid' || st === 'closed';
        return '<tr>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.account_number || '--') + '</td>' +
          '<td>' + site.escapeHtml(r.member_name || '--') + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(r.amount || 0) + '</td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.remaining_balance || 0) + '</strong></td>' +
          '<td class="tabular-nums">' + site.formatUGX(r.penalty_amount || 0) + '</td>' +
          '<td>' + statusTagHtml(r.status) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(isClosed ? 'Cleared' : computeDaysCountdownText(r.deadline)) + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="7">No loans in this range.</td></tr>';
    }

    var invBody = document.getElementById('mdInvestmentsBody');
    if (invBody) {
      var invRows = mdFilterSort(det.investments, 'latest_date', 'total_booked');
      invBody.innerHTML = invRows.map(function (r) {
        return '<tr>' +
          '<td><strong>' + site.escapeHtml(r.plan_name || '--') + '</strong></td>' +
          '<td class="tabular-nums">' + site.escapeHtml(r.slots || 0) + '</td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.total_booked || 0) + '</strong></td>' +
          '<td class="tabular-nums">' + site.formatUGX(r.expected_returns || 0) + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.latest_date || '--') + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="5">No investments booked in this range.</td></tr>';
    }

    var cycBody = document.getElementById('mdCyclesBody');
    if (cycBody) {
      var cycRows = mdFilterSort(det.cycles, 'latest_date', 'total_contribution');
      cycBody.innerHTML = cycRows.map(function (r) {
        return '<tr>' +
          '<td><strong>' + site.escapeHtml(r.cycle_name || '--') + '</strong></td>' +
          '<td><span class="role-tag">' + site.escapeHtml(String(r.cycle_type || 'public').toUpperCase()) + '</span></td>' +
          '<td class="tabular-nums">' + site.escapeHtml(r.members || 0) + '</td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.total_contribution || 0) + '</strong></td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.latest_date || '--') + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="5">No cycle contributions in this range.</td></tr>';
    }

    var prtBody = document.getElementById('mdPartnershipsBody');
    if (prtBody) {
      var prtRows = mdFilterSort(det.partnerships, 'start_date', 'total_invested');
      prtBody.innerHTML = prtRows.map(function (r) {
        return '<tr>' +
          '<td class="font-mono-num">' + site.escapeHtml(String(r.start_date || '').slice(0, 10) || '--') + '</td>' +
          '<td><strong>' + site.escapeHtml(r.project_name || '--') + '</strong>' + (r.partner_name ? '<div style="font-size:0.78rem;color:var(--text-muted);">' + site.escapeHtml(r.partner_name) + '</div>' : '') + '</td>' +
          '<td>' + site.escapeHtml(r.project_type || '--') + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(r.total_invested || 0) + '</td>' +
          '<td class="tabular-nums">' + site.formatUGX(r.return_funds || 0) + '</td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.remaining_balance || 0) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.duration || '--') + '</td>' +
          '<td>' + statusTagHtml(r.status || 'ACTIVE') + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="8">No partnership projects recorded yet.</td></tr>';
    }

    var recBody = document.getElementById('mdRecordsBody');
    if (recBody) {
      var combined = (Array.isArray(det.extraRecords) ? det.extraRecords.slice() : []).concat(
        (Array.isArray(det.expenses) ? det.expenses : []).map(function (ex) {
          return {
            record_date: String(ex.created_at || ex.expense_date || '').slice(0, 10),
            record_code: ex.expense_code || ('EXP-' + ex.id),
            category: 'Internal Expense',
            direction: 'OUT',
            amount: ex.amount || 0,
            counterparty: ex.payee || ex.vendor || '--',
            description: ex.description || ex.title || '--',
            recorded_by_name: ex.created_by_name || ex.requested_by_name || '--'
          };
        })
      );
      var recRows = mdFilterSort(combined, 'record_date', 'amount');
      recBody.innerHTML = recRows.map(function (r) {
        var isOut = String(r.direction || '').toUpperCase() === 'OUT';
        return '<tr>' +
          '<td class="font-mono-num">' + site.escapeHtml(String(r.record_date || '').slice(0, 10) || '--') + '</td>' +
          '<td class="font-mono-num">' + site.escapeHtml(r.record_code || '--') + '</td>' +
          '<td><strong>' + site.escapeHtml(r.category || '--') + '</strong></td>' +
          '<td><span class="role-tag ' + (isOut ? 'status-danger' : 'status-active') + '">' + (isOut ? 'OUT (-)' : 'IN (+)') + '</span></td>' +
          '<td class="tabular-nums"><strong>' + site.formatUGX(r.amount || 0) + '</strong></td>' +
          '<td>' + site.escapeHtml(r.counterparty || '--') + '</td>' +
          '<td style="max-width:240px;font-size:0.82rem;overflow-wrap:anywhere;">' + site.escapeHtml(r.description || '--') + '</td>' +
          '<td>' + site.escapeHtml(r.recorded_by_name || '--') + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="8">No reconciliation records in this range.</td></tr>';
    }
  }

  function loadMdFinancialStatus() {
    return apiFetch('/api/staff/md/financial-status')
      .then(function (data) {
        mdFinanceCache = data || null;
        renderMdFinancialStatus();
      })
      .catch(function (err) {
        showToast(err.message || 'Could not load MD Financial Status.', true);
      });
  }

  function csvCell(v) {
    var s = String(v === undefined || v === null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportMdFinancialCsv() {
    if (!mdFinanceCache) {
      showToast('Load financial data first before downloading.', true);
      return;
    }
    var det = mdFinanceCache.details || {};
    var cat = (document.getElementById('mdFilterCategory') || {}).value || 'all';
    var lines = [['Category', 'Date', 'Reference / Account', 'Name / Plan / Type', 'Direction', 'Amount (UGX)', 'Balance / Remaining / Penalty', 'Status / Notes'].map(csvCell).join(',')];

    var pushRow = function (arr) { lines.push(arr.map(csvCell).join(',')); };
    if (cat === 'all' || cat === 'savings') {
      mdFilterSort(det.savings, 'date', 'amount').forEach(function (r) {
        pushRow(['Savings', r.date, r.account_number, r.member_name + ' - ' + r.type, 'LIABILITY', r.amount, r.amount, 'Active']);
      });
    }
    if (cat === 'all' || cat === 'loans') {
      mdFilterSort(det.loans, 'date', 'amount').forEach(function (r) {
        pushRow(['Loan', r.date, r.account_number, r.member_name, 'ASSET', r.amount, 'Rem: ' + r.remaining_balance + ' | Pen: ' + r.penalty_amount, r.status + ' | Due ' + r.deadline]);
      });
    }
    if (cat === 'all' || cat === 'investments') {
      mdFilterSort(det.investments, 'latest_date', 'total_booked').forEach(function (r) {
        pushRow(['Investment', r.latest_date, r.slots + ' slots', r.plan_name, 'LIABILITY', r.total_booked, 'Est Return: ' + r.expected_returns, 'Active']);
      });
    }
    if (cat === 'all' || cat === 'cycles') {
      mdFilterSort(det.cycles, 'latest_date', 'total_contribution').forEach(function (r) {
        pushRow(['Cycle (' + r.cycle_type + ')', r.latest_date, r.members + ' members', r.cycle_name, 'LIABILITY', r.total_contribution, r.total_contribution, 'Active']);
      });
    }
    if (cat === 'all' || cat === 'partnerships') {
      mdFilterSort(det.partnerships, 'start_date', 'total_invested').forEach(function (r) {
        pushRow(['Partnership', r.start_date, r.project_code, r.project_name + ' (' + r.project_type + ')', 'ASSET', r.total_invested, 'Ret: ' + r.return_funds + ' | Rem: ' + r.remaining_balance, r.duration + ' | ' + r.status]);
      });
    }
    if (cat === 'all' || cat === 'expenses') {
      (det.expenses || []).forEach(function (e) {
        pushRow(['Expense', String(e.created_at || '').slice(0, 10), e.expense_code || e.id, e.description || e.title || 'Internal Expense', 'OUT', e.amount, '', e.status]);
      });
    }
    if (cat === 'all' || cat === 'records') {
      mdFilterSort(det.extraRecords, 'record_date', 'amount').forEach(function (r) {
        pushRow([r.category, r.record_date, r.record_code, r.counterparty || r.description, r.direction, r.amount, '', r.description + ' | By ' + (r.recorded_by_name || '')]);
      });
    }

    var blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'SHIMOGY-Financial-Report-' + cat + '-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('CSV financial report downloaded.', false);
  }

  function bindAlertsAndMdEvents() {
    var alertsFilter = document.getElementById('alertsFilterSelect');
    if (alertsFilter) alertsFilter.addEventListener('change', renderSecurityAlerts);
    var refreshAlertsBtn = document.getElementById('refreshAlertsBtn');
    if (refreshAlertsBtn) refreshAlertsBtn.addEventListener('click', loadSecurityAlerts);

    var unlockForm = document.getElementById('unlockAccountForm');
    if (unlockForm) {
      unlockForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var fb = document.getElementById('unlockAccountFeedback');
        var payload = {
          account_type: document.getElementById('unlockAccType').value,
          id: Number(document.getElementById('unlockAccId').value),
          reason: document.getElementById('unlockAccReason').value.trim()
        };
        apiFetch('/api/staff/unlock-account', { method: 'POST', body: JSON.stringify(payload) })
          .then(function () {
            if (fb) fb.innerHTML = '<div class="alert-box alert-success">Account unlocked and re-enabled successfully.</div>';
            unlockForm.reset();
            loadSecurityAlerts();
          })
          .catch(function (err) {
            if (fb) fb.innerHTML = '<div class="alert-box alert-danger">' + site.escapeHtml(err.message) + '</div>';
          });
      });
    }

    ['mdFilterDateFrom', 'mdFilterDateTo', 'mdSortMode'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', renderMdFinancialStatus);
    });
    var mdRefreshBtn = document.getElementById('mdRefreshBtn');
    if (mdRefreshBtn) mdRefreshBtn.addEventListener('click', loadMdFinancialStatus);
    var mdExportBtn = document.getElementById('mdExportCsvBtn');
    if (mdExportBtn) mdExportBtn.addEventListener('click', exportMdFinancialCsv);

    var prtForm = document.getElementById('mdAddPartnershipForm');
    if (prtForm) {
      prtForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var payload = {
          project_name: document.getElementById('mdPrtName').value.trim(),
          partner_name: document.getElementById('mdPrtPartner').value.trim(),
          project_type: document.getElementById('mdPrtType').value,
          total_invested: Number(document.getElementById('mdPrtInvested').value || 0),
          return_funds: Number(document.getElementById('mdPrtReturned').value || 0),
          duration: document.getElementById('mdPrtDuration').value.trim(),
          start_date: document.getElementById('mdPrtDate').value || new Date().toISOString().slice(0, 10)
        };
        apiFetch('/api/staff/md/partnerships', { method: 'POST', body: JSON.stringify(payload) })
          .then(function () {
            showToast('Partnership project added.', false);
            prtForm.reset();
            loadMdFinancialStatus();
          })
          .catch(function (err) { showToast(err.message, true); });
      });
    }

    var recForm = document.getElementById('mdAddRecordForm');
    if (recForm) {
      recForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var payload = {
          category: document.getElementById('mdRecCategory').value,
          direction: document.getElementById('mdRecDirection').value,
          amount: Number(document.getElementById('mdRecAmount').value || 0),
          counterparty: document.getElementById('mdRecCounterparty').value.trim(),
          description: document.getElementById('mdRecDesc').value.trim(),
          record_date: document.getElementById('mdRecDate').value || new Date().toISOString().slice(0, 10)
        };
        apiFetch('/api/staff/md/financial-records', { method: 'POST', body: JSON.stringify(payload) })
          .then(function () {
            showToast('Financial record saved.', false);
            recForm.reset();
            loadMdFinancialStatus();
          })
          .catch(function (err) { showToast(err.message, true); });
      });
    }
  }

  initAdminSubtabs();
  bindV2Events();
  bindAlertsAndMdEvents();

  // Set default date for update form
  var dateEl = document.getElementById('updDate');
  if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];

  syncCloudButtonVisibility();
  if (getToken() && (window.location.protocol === 'file:' || getToken().indexOf('cloud_') !== 0)) {
    loadOverview();
  } else {
    if (getToken() && getToken().indexOf('cloud_') === 0) {
      setToken('');
    }
    checkFirstRunSetup();
  }
})();
