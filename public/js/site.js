/* Shared site helpers: navigation dropdowns, scroll reveals, WhatsApp handoff, keyboard accessibility, cookie consent, business details hydration */
(function () {
  'use strict';

  var revealObserver = null;

  window.ShimogySite = {
    dataPromise: null,
    defaultWhatsapp: '256752259416',

    escapeHtml: function (str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    formatUGX: function (val) {
      var num = Number(val || 0);
      if (Number.isNaN(num)) num = 0;
      return 'UGX ' + Math.round(num).toLocaleString('en-US');
    },

    sanitizeUrl: function (url, fallback, allowDataImage) {
      var clean = String(url || '').trim();
      if (!clean) return fallback || '';
      var lower = clean.toLowerCase().replace(/[\u0000-\u001F\u007F\s]+/g, '');
      if (
        lower.indexOf('javascript:') === 0 ||
        lower.indexOf('vbscript:') === 0 ||
        lower.indexOf('data:text/') === 0 ||
        lower.indexOf('data:application/') === 0 ||
        lower.indexOf('data:image/svg') === 0
      ) {
        return fallback || '';
      }
      var safeDataImageRe = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
      if (lower.indexOf('data:') === 0) {
        return allowDataImage === true && safeDataImageRe.test(clean) ? clean : (fallback || '');
      }
      var candidate = clean;
      if (candidate.indexOf('//') === 0) {
        candidate = 'https:' + candidate;
      } else if (
        candidate.indexOf('/') !== 0 &&
        candidate.indexOf('assets/') !== 0 &&
        candidate.indexOf('https://') !== 0 &&
        candidate.indexOf('http://') !== 0 &&
        candidate.indexOf('mailto:') !== 0 &&
        candidate.indexOf('tel:') !== 0 &&
        !/^(?:\.\/)?[a-zA-Z0-9._-]+\.html([#?].*)?$/.test(candidate) &&
        /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/|$|\?)/.test(candidate)
      ) {
        candidate = 'https://' + candidate;
      }
      var driveFileMatch = candidate.match(/^https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
      if (driveFileMatch) {
        return 'https://drive.google.com/thumbnail?id=' + driveFileMatch[1] + '&sz=w1200';
      }
      var driveOpenMatch = candidate.match(/^https?:\/\/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
      if (driveOpenMatch) {
        return 'https://drive.google.com/thumbnail?id=' + driveOpenMatch[1] + '&sz=w1200';
      }
      if (
        candidate.indexOf('/') === 0 ||
        candidate.indexOf('assets/') === 0 ||
        candidate.indexOf('https://') === 0 ||
        candidate.indexOf('http://') === 0 ||
        candidate.indexOf('mailto:') === 0 ||
        candidate.indexOf('tel:') === 0 ||
        /^(?:\.\/)?[a-zA-Z0-9._-]+\.html([#?].*)?$/.test(candidate)
      ) {
        return candidate;
      }
      return fallback || '';
    },

    todayISO: function () {
      return new Date().toISOString().split('T')[0];
    },

    addDaysToISO: function (baseDateStr, daysToAdd) {
      var clean = String(baseDateStr || '').slice(0, 10);
      var base = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? new Date(clean + 'T00:00:00Z') : new Date();
      if (Number.isNaN(base.getTime())) base = new Date();
      base.setUTCDate(base.getUTCDate() + Number(daysToAdd || 0));
      return base.toISOString().split('T')[0];
    },

    parseDurationDays: function (durationText, fallbackDays) {
      var s = String(durationText || '').toLowerCase();
      var m = s.match(/(\d+)/);
      var n = m ? Number(m[1]) : 0;
      if (s.indexOf('year') !== -1) return (n || 1) * 365;
      if (s.indexOf('month') !== -1) return (n || 1) * 30;
      if (s.indexOf('bi-week') !== -1) return 14;
      if (s.indexOf('week') !== -1) return (n || 1) * 7;
      if (s.indexOf('daily') !== -1) return 1;
      if (n > 0) return n;
      return fallbackDays || 30;
    },

    computeReturnsDate: function (inv) {
      var given = String((inv && inv.returns_date) || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
      var base = String((inv && inv.created_at) || this.todayISO()).slice(0, 10);
      var days = this.parseDurationDays(inv && inv.duration, 60);
      return this.addDaysToISO(base, days);
    },

    computeLoanReturnDate: function (loan) {
      var given = String((loan && loan.return_date) || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
      var base = String((loan && loan.request_date) || (loan && loan.created_at) || this.todayISO()).slice(0, 10);
      var days = this.parseDurationDays(loan && loan.duration, 30);
      return this.addDaysToISO(base, days);
    },

    computeLoanCountdown: function (loan) {
      var status = String((loan && loan.status) || 'active').toLowerCase();
      var returnDate = this.computeLoanReturnDate(loan);
      if (status === 'paid' || status === 'settled' || status === 'closed') {
        return { returnDate: returnDate, label: 'Settled / Paid', tone: 'ok', daysLeft: 0 };
      }
      var today = new Date(this.todayISO() + 'T00:00:00Z');
      var target = new Date(returnDate + 'T00:00:00Z');
      if (Number.isNaN(target.getTime())) {
        return { returnDate: returnDate, label: 'Pending schedule', tone: 'neutral', daysLeft: null };
      }
      var diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
      if (diffDays > 7) {
        return { returnDate: returnDate, label: diffDays + ' days remaining', tone: 'ok', daysLeft: diffDays };
      }
      if (diffDays > 1) {
        return { returnDate: returnDate, label: diffDays + ' days remaining', tone: 'warn', daysLeft: diffDays };
      }
      if (diffDays === 1) {
        return { returnDate: returnDate, label: '1 day remaining (Due Tomorrow)', tone: 'warn', daysLeft: 1 };
      }
      if (diffDays === 0) {
        return { returnDate: returnDate, label: 'Due Today', tone: 'danger', daysLeft: 0 };
      }
      var overdue = Math.abs(diffDays);
      return { returnDate: returnDate, label: 'Overdue by ' + overdue + (overdue === 1 ? ' day' : ' days'), tone: 'danger', daysLeft: diffDays };
    },

    normalizeSavingsStatus: function (accountType, status) {
      var raw = String(status || '').trim().toLowerCase();
      if (raw === 'suspended' || raw === 'closed') return status;
      if (String(accountType || '').toLowerCase().indexOf('fixed') !== -1) return 'Locked';
      return 'Available';
    },

    computeCycleTurnState: function (cycle) {
      var totalClients = Math.max(2, Number((cycle && cycle.number_of_members) || 10));
      var initialTurn = Math.min(totalClients, Math.max(1, Number((cycle && cycle.cycle_number) || 1)));
      var cycleType = String((cycle && cycle.cycle_type) || 'public').toLowerCase() === 'custom' ? 'custom' : 'public';
      var status = String((cycle && cycle.status) || 'active').toLowerCase();
      var periodDays = Math.max(1, this.parseDurationDays(cycle && cycle.payout_duration, 7));

      var joinStr = String((cycle && (cycle.join_date || cycle.created_at)) || this.todayISO()).slice(0, 10);
      var joinDate = /^\d{4}-\d{2}-\d{2}$/.test(joinStr) ? new Date(joinStr + 'T00:00:00Z') : new Date();
      var today = new Date(this.todayISO() + 'T00:00:00Z');
      var elapsedDays = Math.max(0, Math.floor((today.getTime() - joinDate.getTime()) / 86400000));
      var elapsedTurns = Math.floor(elapsedDays / periodDays);
      var currentTurn = Math.max(0, initialTurn - elapsedTurns);
      var daysToNext = Math.max(0, currentTurn * periodDays - elapsedDays);

      if (status === 'exited' || status === 'stopped' || status === 'completed') {
        return {
          initialTurn: initialTurn,
          currentTurn: currentTurn,
          totalClients: totalClients,
          cycleType: cycleType,
          status: status,
          payoutReached: false,
          daysToPayout: 0,
          label: '#' + initialTurn + ' (' + (status === 'exited' ? 'Exited' : status === 'stopped' ? 'Stopped' : 'Completed') + ')',
          subLabel: cycleType === 'custom' ? 'Custom Cycle' : 'Public Cycle'
        };
      }

      if (status === 'exit_pending') {
        return {
          initialTurn: initialTurn,
          currentTurn: currentTurn,
          totalClients: totalClients,
          cycleType: cycleType,
          status: status,
          payoutReached: false,
          daysToPayout: daysToNext,
          label: 'My Cycle #' + Math.max(1, currentTurn) + ' of ' + totalClients,
          subLabel: 'Exit requested · Awaiting Admin approval'
        };
      }

      if (currentTurn <= 0) {
        return {
          initialTurn: initialTurn,
          currentTurn: 0,
          totalClients: totalClients,
          cycleType: cycleType,
          status: status,
          payoutReached: true,
          daysToPayout: 0,
          label: 'Payout Day Reached!',
          subLabel: 'Started at #' + initialTurn + ' · Turn Ready'
        };
      }

      return {
        initialTurn: initialTurn,
        currentTurn: currentTurn,
        totalClients: totalClients,
        cycleType: cycleType,
        status: status,
        payoutReached: false,
        daysToPayout: daysToNext,
        label: 'My Cycle #' + currentTurn + ' of ' + totalClients,
        subLabel: '~' + daysToNext + 'd to payout (from #' + initialTurn + ')'
      };
    },

    assetUrl: function (url) {
      var clean = this.sanitizeUrl(url, 'assets/shimogy/shimogy_app_logo.jpg', true);
      if (!clean) return 'assets/shimogy/shimogy_app_logo.jpg';
      if (
        clean.indexOf('logobg_263a028d.png') !== -1 ||
        clean.indexOf('logo2_be71428a.jpg') !== -1 ||
        clean.indexOf('logo_0d5f0bde.jpg') !== -1 ||
        clean.indexOf('logobg_e003f953.jpg') !== -1
      ) {
        clean = 'assets/shimogy/shimogy_app_logo.jpg';
      }
      if (clean.indexOf('/assets/') === 0) {
        return clean.slice(1);
      }
      if (window.location && window.location.protocol === 'file:' && clean.indexOf('/') === 0 && clean.indexOf('//') !== 0 && clean.indexOf('/api/') !== 0) {
        return clean.slice(1);
      }
      return clean;
    },

    buildWhatsAppUrl: function (phone, message) {
      var digits = String(phone || this.defaultWhatsapp || '256752259416').replace(/\D/g, '');
      if (digits.startsWith('0') && digits.length >= 10) {
        digits = '256' + digits.slice(1);
      }
      if (!digits) digits = '256752259416';
      var encoded = encodeURIComponent(String(message || 'Hello SHIMOGY Investment Group Operations Team, I would like assistance.'));
      return 'https://wa.me/' + digits + '?text=' + encoded;
    },

    triggerWhatsApp: function (phone, message) {
      var url = this.buildWhatsAppUrl(phone, message);
      try {
        var link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } catch (_e) {}
      return url;
    },

    getCookie: function (name) {
      try {
        var prefix = String(name || '') + '=';
        var parts = String(document.cookie || '').split(';');
        for (var i = 0; i < parts.length; i++) {
          var item = parts[i].trim();
          if (item.indexOf(prefix) === 0) {
            return decodeURIComponent(item.slice(prefix.length));
          }
        }
      } catch (_e) {}
      return '';
    },

    ensureCsrfToken: function (forceRefresh) {
      var self = this;
      var existing = !forceRefresh ? this.getCookie('shimogy_csrf') : '';
      if (existing) return Promise.resolve(existing);
      if (this._csrfPromise && !forceRefresh) return this._csrfPromise;
      var fn = (typeof window.shimogyFetch === 'function' ? window.shimogyFetch : window.fetch);
      this._csrfPromise = fn.call(window, '/api/csrf-token?_=' + Date.now(), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      })
        .then(function (r) {
          return r && typeof r.json === 'function' ? r.json().catch(function () { return {}; }) : {};
        })
        .then(function (d) {
          self._csrfPromise = null;
          return (d && d.csrfToken) || self.getCookie('shimogy_csrf') || '';
        })
        .catch(function () {
          self._csrfPromise = null;
          return self.getCookie('shimogy_csrf') || '';
        });
      return this._csrfPromise;
    },

    apiFetch: function (input, init) {
      var self = this;
      var fn = (typeof window.shimogyFetch === 'function' ? window.shimogyFetch : window.fetch);
      var opts = Object.assign({}, init || {});
      var method = String(opts.method || 'GET').toUpperCase();
      if (!opts.credentials) opts.credentials = 'same-origin';
      var headersObj = {};
      if (opts.headers) {
        if (typeof opts.headers.forEach === 'function') {
          opts.headers.forEach(function (v, k) { headersObj[k] = v; });
        } else {
          Object.assign(headersObj, opts.headers);
        }
      }
      if (!headersObj['X-Requested-With']) {
        headersObj['X-Requested-With'] = 'XMLHttpRequest';
      }
      var isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
      var urlStr = typeof input === 'string' ? input : (input && input.url) || '';
      if (!isMutation || urlStr.indexOf('/api/') !== 0 || urlStr === '/api/csrf-token') {
        opts.headers = headersObj;
        return fn.call(window, input, opts);
      }
      function sendWithToken(tok, allowRetry) {
        var reqHeaders = Object.assign({}, headersObj);
        if (tok) reqHeaders['X-CSRF-Token'] = tok;
        var reqOpts = Object.assign({}, opts, { headers: reqHeaders });
        return fn.call(window, input, reqOpts).then(function (res) {
          if (!allowRetry || !res || res.status !== 403 || typeof res.clone !== 'function') {
            return res;
          }
          return res.clone().text().then(function (txt) {
            if (!/csrf/i.test(txt || '')) return res;
            return self.ensureCsrfToken(true).then(function (freshTok) {
              if (!freshTok) return res;
              var retryHeaders = Object.assign({}, headersObj);
              retryHeaders['X-CSRF-Token'] = freshTok;
              return fn.call(window, input, Object.assign({}, opts, { headers: retryHeaders }));
            });
          }).catch(function () {
            return res;
          });
        });
      }
      var cookieTok = this.getCookie('shimogy_csrf');
      if (cookieTok) {
        return sendWithToken(cookieTok, true);
      }
      return this.ensureCsrfToken(false).then(function (tok) {
        return sendWithToken(tok, true);
      });
    },

    fetchSiteData: function () {
      if (!this.dataPromise) {
        var cacheKey = 'shimogy_site_data_v1';
        var cacheTtlMs = 2 * 60 * 1000;
        try {
          var cachedRaw = sessionStorage.getItem(cacheKey);
          if (cachedRaw) {
            var parsed = JSON.parse(cachedRaw);
            if (parsed && parsed.ts && Date.now() - Number(parsed.ts) < cacheTtlMs && parsed.data) {
              this.dataPromise = Promise.resolve(parsed.data);
              return this.dataPromise;
            }
          }
        } catch (_e) {}

        this.dataPromise = this.apiFetch('/api/site-data')
          .then(function (res) {
            if (!res.ok) throw new Error('Failed to load site data');
            return res.json();
          })
          .then(function (data) {
            try {
              sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: data }));
            } catch (_e) {}
            return data;
          })
          .catch(function () {
            return { settings: {}, heroSlides: [], testimonials: [], plans: [], publicCycles: [], updates: [] };
          });
      }
      return this.dataPromise;
    },

    initImageTransitions: function (root) {
      var self = this;
      var scope = root || document;
      var imgs = scope.querySelectorAll('img');
      imgs.forEach(function (img, idx) {
        if (img.closest('.leaflet-container')) return;
        img.setAttribute('referrerpolicy', 'no-referrer');
        if (img.classList.contains('brand-logo') || img.classList.contains('hero-slide-bg')) {
          var heroSrc = img.getAttribute('src');
          if (heroSrc && heroSrc.indexOf('/assets/') === 0) {
            img.setAttribute('src', self.assetUrl(heroSrc));
          }
          return;
        }
        img.classList.add('img-lively');
        var rawSrc = img.getAttribute('src');
        if (rawSrc) {
          var normalized = self.assetUrl(rawSrc);
          if (normalized !== rawSrc && rawSrc.indexOf('/assets/') === 0) {
            img.setAttribute('src', normalized);
          }
        }

        var markLoaded = function () {
          requestAnimationFrame(function () {
            img.classList.add('is-img-loaded');
          });
        };

        if (!img.dataset.livelyBound) {
          img.dataset.livelyBound = '1';
          img.addEventListener('load', markLoaded);
          img.addEventListener('error', function () {
            if (!img.dataset.fallbackApplied) {
              img.dataset.fallbackApplied = '1';
              img.setAttribute('src', self.assetUrl('assets/shimogy/shimogy_app_logo.jpg'));
            }
            markLoaded();
          });
        }

        if (img.complete && img.naturalWidth > 0) {
          setTimeout(markLoaded, Math.min(idx * 30, 180));
        } else if (img.complete && img.naturalWidth === 0 && img.getAttribute('src') && !img.dataset.fallbackApplied) {
          img.dataset.fallbackApplied = '1';
          img.setAttribute('src', self.assetUrl('assets/shimogy/shimogy_app_logo.jpg'));
          markLoaded();
        }
      });
    },

    initNavigation: function () {
      var header = document.querySelector('.site-header');
      if (header) {
        var syncHeaderOffset = function () {
          var h = header.offsetHeight || 80;
          document.documentElement.style.setProperty('--header-sticky-offset', h + 'px');
        };
        var syncHeaderScroll = function () {
          header.classList.toggle('scrolled', (window.scrollY || window.pageYOffset || 0) > 18);
        };
        syncHeaderOffset();
        syncHeaderScroll();
        window.addEventListener('scroll', syncHeaderScroll, { passive: true });
        window.addEventListener('resize', syncHeaderOffset, { passive: true });
        if (typeof ResizeObserver === 'function') {
          try {
            new ResizeObserver(syncHeaderOffset).observe(header);
          } catch (_e) {}
        }
      }

      var menuBtn = document.getElementById('mobileMenuBtn');
      var nav = document.getElementById('primaryNav');
      if (menuBtn && nav) {
        menuBtn.addEventListener('click', function () {
          var isOpen = nav.classList.toggle('open');
          menuBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        });
      }

      var closeAllDropdowns = function (exceptItem) {
        document.querySelectorAll('.nav-item.open').forEach(function (item) {
          if (item !== exceptItem) {
            item.classList.remove('open');
            var btn = item.querySelector('.nav-dropdown-toggle');
            if (btn) btn.setAttribute('aria-expanded', 'false');
          }
        });
      };

      document.querySelectorAll('.nav-dropdown-toggle').forEach(function (toggle) {
        toggle.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          var parent = toggle.closest('.nav-item');
          if (!parent) return;
          var willOpen = !parent.classList.contains('open');
          closeAllDropdowns(parent);
          parent.classList.toggle('open', willOpen);
          toggle.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
      });

      document.addEventListener('click', function (e) {
        if (!e.target.closest('.nav-item')) {
          closeAllDropdowns(null);
        }
      });

      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          closeAllDropdowns(null);
          if (nav && menuBtn && nav.classList.contains('open')) {
            nav.classList.remove('open');
            menuBtn.setAttribute('aria-expanded', 'false');
            menuBtn.focus();
          }
        }
      });
    },

    flushVisibleReveals: function () {
      var vh = window.innerHeight || document.documentElement.clientHeight || 800;
      document.querySelectorAll('.reveal:not(.is-visible)').forEach(function (el) {
        if (el.closest('.tab-panel:not(.active)')) return;
        var rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        if (rect.top <= vh * 0.96 && rect.bottom >= -20) {
          el.classList.add('is-visible');
        }
      });
    },

    observeReveals: function (root) {
      var self = this;
      var scope = root || document;
      this.initImageTransitions(scope);

      var targets = scope.querySelectorAll(
        '.section-heading, .plan-card, .numbered-card, .kpi-box, .testimonial-card, .feature-panel, .loan-box, .news-card, .hero-main, .hero-side-card, .sidebar-section, .chart-card, .panel-card, .form-card, .info-banner, .alert-box, .table-wrap, .div-photo-shell, .photo-showcase-frame, .filter-bar, .section-label, .kpi-strip > *, .numbered-grid > *, .loan-grid > *, .two-col-grid > div, .section > .container > div:not(.trending-grid):not(.numbered-grid):not(.kpi-strip):not(.charts-grid):not(.testimonials-grid):not(.two-col-grid):not(.loan-grid):not(.news-layout):not(.admin-finance-grid):not(.admin-overview-tables):not(.filter-bar):not(.section-heading):not(.modal-backdrop):not(#loadMoreWrap), .legal-article, .legal-article > h2, .legal-article > p, .legal-article > ul, .footer-grid > *'
      );

      if (!('IntersectionObserver' in window)) {
        targets.forEach(function (el) {
          el.classList.add('reveal', 'is-visible');
        });
        return;
      }

      if (!revealObserver) {
        revealObserver = new IntersectionObserver(
          function (entries) {
            entries.forEach(function (entry) {
              if (entry.isIntersecting) {
                entry.target.classList.add('is-visible');
                revealObserver.unobserve(entry.target);
              }
            });
          },
          { threshold: 0.04, rootMargin: '0px 0px -12px 0px' }
        );
      }

      if (!window.__shimogyRevealScrollBound) {
        window.__shimogyRevealScrollBound = true;
        var scrollRaf = null;
        var onViewportChange = function () {
          if (scrollRaf) return;
          scrollRaf = requestAnimationFrame(function () {
            scrollRaf = null;
            self.flushVisibleReveals();
          });
        };
        window.addEventListener('scroll', onViewportChange, { passive: true });
        window.addEventListener('resize', onViewportChange, { passive: true });
      }

      var newlyArmed = [];
      targets.forEach(function (el, idx) {
        if (el.closest('.tab-panel:not(.active)')) return;
        if (!el.classList.contains('reveal')) {
          el.classList.add('reveal');

          if (!el.classList.contains('reveal-left') && !el.classList.contains('reveal-right') && !el.classList.contains('reveal-up')) {
            var parent = el.parentElement;
            var siblingIndex = parent ? Array.prototype.indexOf.call(parent.children, el) : idx;
            if (el.classList.contains('hero-side-card') || el.closest('.updates-sidebar')) {
              el.classList.add('reveal-right');
            } else if (el.classList.contains('div-photo-shell') || el.classList.contains('photo-showcase-frame')) {
              el.classList.add(idx % 2 === 0 ? 'reveal-right' : 'reveal-left');
            } else if (el.classList.contains('hero-main') || el.classList.contains('section-heading') || el.classList.contains('panel-card') || el.classList.contains('form-card') || el.classList.contains('table-wrap')) {
              el.classList.add('reveal-up');
            } else {
              el.classList.add(siblingIndex % 2 === 0 ? 'reveal-left' : 'reveal-right');
            }
          }

          var stagger = idx % 4;
          if (stagger > 0) el.classList.add('reveal-delay-' + stagger);
          newlyArmed.push(el);
        } else if (!el.classList.contains('is-visible')) {
          newlyArmed.push(el);
        }
      });

      if (newlyArmed.length) {
        requestAnimationFrame(function () {
          newlyArmed.forEach(function (el) {
            revealObserver.observe(el);
          });
          requestAnimationFrame(function () {
            self.flushVisibleReveals();
          });
        });
      } else {
        this.flushVisibleReveals();
      }
    },

    openModal: function (modalEl) {
      if (!modalEl) return;
      modalEl.classList.add('open');
      modalEl.setAttribute('aria-hidden', 'false');
      var focusable = modalEl.querySelector('input, select, button, textarea, a[href]');
      if (focusable) {
        setTimeout(function () {
          focusable.focus();
        }, 40);
      }
    },

    closeModal: function (modalEl) {
      if (!modalEl) return;
      modalEl.classList.remove('open');
      modalEl.setAttribute('aria-hidden', 'true');
    },

    initModals: function () {
      var self = this;
      document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
        backdrop.addEventListener('click', function (e) {
          if (e.target === backdrop) self.closeModal(backdrop);
        });
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          document.querySelectorAll('.modal-backdrop.open').forEach(function (m) {
            self.closeModal(m);
          });
        }
      });
    },

    initCookies: function () {
      var banner = document.getElementById('cookieBanner');
      if (!banner) return;
      var saved = '';
      try {
        saved = localStorage.getItem('shimogy_cookie_consent') || '';
      } catch (_e) {
        saved = '';
      }
      if (!saved) {
        banner.classList.add('show');
      }
      var acceptAll = document.getElementById('cookieAcceptAll');
      var essentialOnly = document.getElementById('cookieEssentialOnly');
      if (acceptAll) {
        acceptAll.addEventListener('click', function () {
          try { localStorage.setItem('shimogy_cookie_consent', 'all'); } catch (_e) {}
          banner.classList.remove('show');
        });
      }
      if (essentialOnly) {
        essentialOnly.addEventListener('click', function () {
          try { localStorage.setItem('shimogy_cookie_consent', 'essential'); } catch (_e) {}
          banner.classList.remove('show');
        });
      }
    },

    hydrateBusinessInfo: function (data) {
      var self = this;
      var s = (data && data.settings) || {};
      if (s.whatsapp_number) {
        this.defaultWhatsapp = s.whatsapp_number;
      }

      var setText = function (id, val) {
        var el = document.getElementById(id);
        if (el && val) el.textContent = val;
      };
      var setHref = function (id, val) {
        var el = document.getElementById(id);
        var safe = self.sanitizeUrl(val, '');
        if (el && safe) el.setAttribute('href', safe);
      };

      setText('footerCompanyName', s.company_name);
      setText('footerRegInfo', s.registration_info);
      setText('footerAddress', s.address);
      setText('footerHours', s.working_hours);
      setText('footerEmail', s.email);
      setText('footerPhonePrimary', s.phone_primary);
      setText('footerPhoneSecondary', s.phone_secondary);

      if (s.email) setHref('footerEmailLink', 'mailto:' + s.email);
      if (s.social_facebook) setHref('socialFacebook', s.social_facebook);
      if (s.social_tiktok) setHref('socialTiktok', s.social_tiktok);
      if (s.social_youtube) setHref('socialYoutube', s.social_youtube);
      if (s.social_instagram) setHref('socialInstagram', s.social_instagram);

      var waDirectUrl = this.buildWhatsAppUrl(
        s.whatsapp_number || '256752259416',
        'Hello SHIMOGY Investment Group Operations Team, I would like information about your investments, savings, cycles, or loans.'
      );
      setHref('socialWhatsapp', waDirectUrl);
      document.querySelectorAll('.wa-direct-link').forEach(function (el) {
        el.setAttribute('href', waDirectUrl);
      });

      var logoSrc = this.assetUrl(s.logo_url || 'assets/shimogy/shimogy_app_logo.jpg');
      document.querySelectorAll('.brand-logo').forEach(function (img) {
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.setAttribute('src', logoSrc);
      });
    },

    THEME_KEY: 'shimogy_theme',

    getTheme: function () {
      try {
        if (localStorage.getItem(this.THEME_KEY) === 'dark') return 'dark';
      } catch (_e) {}
      return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    },

    applyTheme: function (theme) {
      var isDark = theme === 'dark';
      document.documentElement.classList.toggle('dark', isDark);
      try {
        localStorage.setItem(this.THEME_KEY, isDark ? 'dark' : 'light');
      } catch (_e) {}

      var themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', isDark ? '#08101E' : '#0A192F');
      }

      var btn = document.getElementById('themeToggleBtn');
      if (btn) {
        btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
        btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
        btn.setAttribute('title', isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme');
        btn.innerHTML = isDark
          ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>'
          : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
      }

      try {
        window.dispatchEvent(new CustomEvent('shimogy:theme-change', {
          detail: { theme: isDark ? 'dark' : 'light', isDark: isDark }
        }));
      } catch (_e) {}
    },

    initTheme: function () {
      var self = this;
      var current = this.getTheme();
      this.applyTheme(current);
      var btn = document.getElementById('themeToggleBtn');
      if (btn) {
        btn.addEventListener('click', function () {
          var next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
          self.applyTheme(next);
        });
      }
    },

    initSeoMetadata: function () {
      if (!window.location || (window.location.protocol !== 'http:' && window.location.protocol !== 'https:')) {
        return;
      }
      var cleanUrl = window.location.origin + window.location.pathname;
      var canonical = document.querySelector('link[rel="canonical"]');
      if (canonical) {
        canonical.setAttribute('href', cleanUrl);
      }
      var ogUrl = document.querySelector('meta[property="og:url"]');
      if (!ogUrl && document.head) {
        ogUrl = document.createElement('meta');
        ogUrl.setAttribute('property', 'og:url');
        document.head.appendChild(ogUrl);
      }
      if (ogUrl) {
        ogUrl.setAttribute('content', cleanUrl);
      }
    },

    bindEnquiryForm: function (formId, serviceType, feedbackId) {
      var self = this;
      var form = document.getElementById(formId);
      var fb = document.getElementById(feedbackId);
      if (!form) return;

      var whatsappNum = '256752259416';
      this.fetchSiteData().then(function (data) {
        if (data && data.settings && data.settings.whatsapp_number) {
          whatsappNum = data.settings.whatsapp_number;
        }
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (fb) fb.innerHTML = '';

        var fd = new FormData(form);
        var applicantName = String(fd.get('applicant_name') || '').trim();
        var applicantPhone = String(fd.get('applicant_phone') || '').trim();
        var applicantEmail = String(fd.get('applicant_email') || '').trim();
        var organizationName = String(fd.get('organization_name') || '').trim();
        var topic = String(fd.get('topic') || '').trim();
        var preferredMode = String(fd.get('preferred_mode') || '').trim();
        var summary = String(fd.get('summary') || '').trim();
        var ageConfirmed = !!form.querySelector('[name="age_confirmed"]:checked');

        if (!ageConfirmed) {
          if (fb) fb.innerHTML = '<div class="alert-box alert-error">Please confirm age and policy acknowledgment before submitting.</div>';
          return;
        }

        var submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;

        self.apiFetch('/api/enquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service_type: serviceType,
            applicant_name: applicantName,
            applicant_phone: applicantPhone,
            applicant_email: applicantEmail,
            organization_name: organizationName,
            summary: summary,
            details: {
              topic: topic,
              preferred_mode: preferredMode
            },
            age_confirmed: ageConfirmed
          })
        })
          .then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; });
          })
          .then(function (res) {
            if (!res.ok) {
              if (fb) {
                fb.innerHTML = '<div class="alert-box alert-error">' + self.escapeHtml((res.data && res.data.error) || 'Unable to submit enquiry. Please verify your entries.') + '</div>';
              }
              return;
            }
            var code = (res.data && res.data.enquiry_code) || ('ENQ-' + (res.data && res.data.id || '0'));
            var label = serviceType === 'business_partnership' ? 'Business Partnership' : 'Business Consultation';
            if (fb) {
              fb.innerHTML =
                '<div class="alert-box alert-success">' +
                  '<strong>Enquiry ' + self.escapeHtml(code) + ' logged directly in the SHIMOGY Admin Dashboard</strong> (' + self.escapeHtml(label) + ' &middot; Balance impact: UGX 0). Our Operations Desk has received your submission and will follow up shortly.' +
                '</div>';
            }
            form.reset();
          })
          .catch(function () {
            if (fb) {
              fb.innerHTML = '<div class="alert-box alert-error">Network error. Please try again.</div>';
            }
          })
          .finally(function () {
            if (submitBtn) submitBtn.disabled = false;
          });
      });
    },

    initSeamlessServiceBooking: function () {
      var self = this;
      var formIds = [
        'investRequestForm',
        'savingsRequestForm',
        'loanRequestForm',
        'proposeCycleForm',
        'joinCycleForm',
        'consultationEnquiryForm',
        'partnershipEnquiryForm'
      ];
      var memberToken = '';
      try {
        memberToken = sessionStorage.getItem('shimogy_member_token') || '';
      } catch (_e) {}

      var autofillFromMember = function (form, member) {
        if (!form || !member) return;
        form.setAttribute('data-in-account', '1');
        form.querySelectorAll('input[name*="name" i], input[id*="Name" i]').forEach(function (el) {
          if (el.type === 'text' && !el.value) el.value = member.name || '';
        });
        form.querySelectorAll('input[type="tel"], input[name*="phone" i], input[id*="Phone" i]').forEach(function (el) {
          if (!el.value) el.value = member.phone || '';
        });
        form.querySelectorAll('input[type="email"], input[name*="email" i], input[id*="Email" i]').forEach(function (el) {
          if (!el.value && member.email) el.value = member.email;
        });
        form.querySelectorAll('input[type="checkbox"][name*="age" i], input[type="checkbox"][id*="Age" i], input[type="checkbox"][name*="consent" i]').forEach(function (el) {
          el.checked = true;
        });
      };

      var cachedMember = null;
      var fetchActiveMember = function () {
        if (cachedMember) return Promise.resolve(cachedMember);
        if (!memberToken) return Promise.resolve(null);
        return self.apiFetch('/api/member/me', { headers: { Authorization: 'Bearer ' + memberToken } })
          .then(function (r) { return r && r.ok ? r.json().catch(function () { return null; }) : null; })
          .then(function (d) {
            cachedMember = (d && d.member) || null;
            return cachedMember;
          })
          .catch(function () { return null; });
      };

      formIds.forEach(function (fid) {
        var form = document.getElementById(fid);
        if (!form || form.dataset.seamlessBound) return;
        form.dataset.seamlessBound = '1';

        var bar = document.createElement('div');
        bar.className = 'seamless-booking-bar';
        bar.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 12px;margin-bottom:14px;border-radius:10px;border:1px solid var(--border-light);background:var(--surface-elevated);';
        bar.innerHTML =
          '<button type="button" class="btn btn-primary btn-sm seamless-in-acc-btn">' + (memberToken ? 'Continue in Account' : 'Continue in Account (Sign In)') + '</button>' +
          '<button type="button" class="btn btn-outline btn-sm seamless-guest-btn">Proceed without Account</button>' +
          '<span class="seamless-status-msg" style="font-size:0.8rem;color:var(--text-muted);width:100%;"></span>';
        form.insertBefore(bar, form.firstChild);

        var inBtn = bar.querySelector('.seamless-in-acc-btn');
        var guestBtn = bar.querySelector('.seamless-guest-btn');
        var msgEl = bar.querySelector('.seamless-status-msg');

        if (inBtn) {
          inBtn.addEventListener('click', function () {
            if (!memberToken) {
              window.location.href = 'dashboard.html';
              return;
            }
            inBtn.disabled = true;
            fetchActiveMember().then(function (mem) {
              inBtn.disabled = false;
              if (!mem) {
                window.location.href = 'dashboard.html';
                return;
              }
              autofillFromMember(form, mem);
              inBtn.classList.add('btn-primary');
              inBtn.classList.remove('btn-outline');
              guestBtn.classList.add('btn-outline');
              guestBtn.classList.remove('btn-primary');
              if (msgEl) msgEl.textContent = 'Signed in as ' + (mem.name || 'Client') + '. Details autofilled — after submitting, Requests & Receipts opens automatically.';
            });
          });
        }
        if (guestBtn) {
          guestBtn.addEventListener('click', function () {
            form.removeAttribute('data-in-account');
            guestBtn.classList.add('btn-primary');
            guestBtn.classList.remove('btn-outline');
            inBtn.classList.add('btn-outline');
            inBtn.classList.remove('btn-primary');
            if (msgEl) msgEl.textContent = 'Proceeding as guest. You can create an account after submitting.';
          });
        }

        // Observe feedback box inside form so guest submits show "Create Account to Continue"
        // and logged-in submits link/jump straight to Requests & Receipts
        var fbObserver = new MutationObserver(function () {
          var okBox = form.querySelector('.alert-success');
          if (!okBox || okBox.dataset.seamlessDecorated) return;
          okBox.dataset.seamlessDecorated = '1';
          if (form.getAttribute('data-in-account') === '1' || memberToken) {
            var jump = document.createElement('div');
            jump.style.marginTop = '8px';
            jump.innerHTML = '<a href="dashboard.html#requests" class="btn btn-primary btn-sm">Open Requests &amp; Receipts</a>';
            okBox.appendChild(jump);
            if (form.getAttribute('data-in-account') === '1') {
              setTimeout(function () { window.location.href = 'dashboard.html#requests'; }, 1600);
            }
          } else {
            var cta = document.createElement('div');
            cta.style.marginTop = '8px';
            cta.innerHTML = '<a href="dashboard.html#signup" class="btn btn-primary btn-sm">Create Account to Continue</a>';
            okBox.appendChild(cta);
          }
        });
        fbObserver.observe(form, { childList: true, subtree: true });
      });
    },

    init: function () {
      var self = this;
      this.initSeoMetadata();
      this.initTheme();
      document.querySelectorAll('img[src^="/assets/"]').forEach(function (img) {
        img.setAttribute('src', self.assetUrl(img.getAttribute('src')));
      });
      this.initNavigation();
      this.initModals();
      this.initCookies();
      this.initSeamlessServiceBooking();
      this.observeReveals(document);
      this.fetchSiteData().then(function (data) {
        self.hydrateBusinessInfo(data);
        self.observeReveals(document);
        if (window.ShimogyPWA && typeof window.ShimogyPWA.processSiteDataDiff === 'function') {
          window.ShimogyPWA.processSiteDataDiff(data);
        }
      });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      window.ShimogySite.init();
    });
  } else {
    window.ShimogySite.init();
  }
})();
