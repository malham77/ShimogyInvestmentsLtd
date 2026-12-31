/* Standalone Offline & Static Host Database Fallback Engine
   Automatically powers SHIMOGY Investment Group on:
   - Local computer (file://) without installing Node or any server
   - Cloudflare Pages / GitHub Pages / Netlify static hosting
   - Seamless passthrough to live Express + SQLite (/api/*) when available */
(function () {
  'use strict';

  var DB_KEY = 'shimogy_standalone_db_v1';
  var memoryDbJson = '';

  function todayISO() {
    return new Date().toISOString().split('T')[0];
  }

  function nowISO() {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
  }

  function addDaysToISO(baseDateStr, daysToAdd) {
    var clean = String(baseDateStr || '').slice(0, 10);
    var base = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? new Date(clean + 'T00:00:00Z') : new Date();
    if (isNaN(base.getTime())) base = new Date();
    base.setUTCDate(base.getUTCDate() + Number(daysToAdd || 0));
    return base.toISOString().split('T')[0];
  }

  function parseDurationDays(durationText, fallbackDays) {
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
  }

  function computeReturnsDate(startDate, duration, explicitDate) {
    var given = String(explicitDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
    return addDaysToISO(startDate || todayISO(), parseDurationDays(duration, 60));
  }

  function computeLoanReturnDate(requestDate, duration, explicitDate) {
    var given = String(explicitDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
    return addDaysToISO(requestDate || todayISO(), parseDurationDays(duration, 30));
  }

  function normalizeSavingsStatus(accountType, requestedStatus) {
    var raw = String(requestedStatus || '').trim().toLowerCase();
    if (raw === 'suspended' || raw === 'closed') return requestedStatus;
    if (String(accountType || '').toLowerCase().indexOf('fixed') !== -1) return 'Locked';
    return 'Available';
  }

  var ALLOWED_SETTING_KEYS = {
    company_name: 1, short_name: 1, slogan: 1, registration_info: 1,
    phone_primary: 1, phone_secondary: 1, whatsapp_number: 1, email: 1,
    address: 1, working_hours: 1, social_facebook: 1, social_tiktok: 1,
    social_youtube: 1, social_instagram: 1, logo_url: 1, about_mission: 1,
    about_vision: 1, about_story: 1, stats_members: 1, stats_capital: 1,
    stats_years: 1, stats_hours: 1, risk_disclosure: 1, age_consent_policy: 1,
    quick_updates_ticker: 1
  };

  function sha256Hex(ascii) {
    var rightRotate = function (value, amount) { return (value >>> amount) | (value << (32 - amount)); };
    var mathPow = Math.pow;
    var maxWord = mathPow(2, 32);
    var result = '';
    var words = [];
    var s = unescape(encodeURIComponent(String(ascii || '')));
    var asciiBitLength = s.length * 8;
    var hash = [];
    var k = [];
    var primeCounter = 0;
    var isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (var i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    s += '\x80';
    while ((s.length % 64) - 56) s += '\x00';
    for (var idx = 0; idx < s.length; idx++) {
      var code = s.charCodeAt(idx);
      words[idx >> 2] |= code << (((3 - idx) % 4) * 8);
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (var j = 0; j < words.length;) {
      var w = words.slice(j, (j += 16));
      var oldHash = hash;
      hash = hash.slice(0, 8);
      for (var r = 0; r < 64; r++) {
        var w15 = w[r - 15];
        var w2 = w[r - 2];
        var a = hash[0];
        var e = hash[4];
        var temp1 =
          hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[r] +
          (w[r] =
            r < 16
              ? w[r]
              : (w[r - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[r - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        var temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (var t = 0; t < 8; t++) hash[t] = (hash[t] + oldHash[t]) | 0;
    }
    for (var x = 0; x < 8; x++) {
      for (var y = 3; y + 1; y--) {
        var b = (hash[x] >> (y * 8)) & 255;
        result += (b < 16 ? '0' : '') + b.toString(16);
      }
    }
    return result;
  }

  function randomHex(byteCount) {
    var bytes = new Uint8Array(byteCount || 16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    var out = '';
    for (var j = 0; j < bytes.length; j++) {
      out += (bytes[j] < 16 ? '0' : '') + bytes[j].toString(16);
    }
    return out;
  }

  function constantTimeEquals(a, b) {
    var sa = String(a || '');
    var sb = String(b || '');
    if (!sa || sa.length !== sb.length) return false;
    var diff = 0;
    for (var i = 0; i < sa.length; i++) {
      diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    }
    return diff === 0;
  }

  function hashLocalPassword(password) {
    var salt = randomHex(12);
    var digest = sha256Hex('shimogy-local-v1:' + salt + ':' + String(password || ''));
    return '$sha256$' + salt + '$' + digest;
  }

  function verifyLocalPassword(password, storedHash) {
    var h = String(storedHash || '');
    if (!h || h.indexOf('unclaimed:') === 0) return false;
    if (h.indexOf('$sha256$') === 0) {
      var parts = h.split('$');
      if (parts.length !== 4) return false;
      var computed = sha256Hex('shimogy-local-v1:' + parts[2] + ':' + String(password || ''));
      return constantTimeEquals(computed, parts[3]);
    }
    return false;
  }

  function revokeOtherSessions(db, role, userId, keepToken) {
    if (!db.sessions) return;
    Object.keys(db.sessions).forEach(function (tok) {
      var s = db.sessions[tok];
      if (s && s.role === role && Number(s.user_id) === Number(userId) && tok !== keepToken) {
        delete db.sessions[tok];
      }
    });
  }

  function sanitizeUrl(url, fallback, allowDataImage) {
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
  }

  function normalizePhone(phone) {
    var digits = String(phone || '').replace(/\D/g, '');
    if (digits.indexOf('256') === 0 && digits.length >= 12) {
      return '0' + digits.slice(3);
    }
    return digits || String(phone || '').trim();
  }

  var LEGACY_ASSET_SEGMENT = ['assets', ['ai', 'studio'].join('')].join('/');
  var LEGACY_ASSET_SLASH_RE = new RegExp('\\/' + LEGACY_ASSET_SEGMENT + '\\/', 'g');
  var LEGACY_ASSET_BARE_RE = new RegExp(LEGACY_ASSET_SEGMENT + '\\/', 'g');
  function migrateAssetPathStr(val) {
    if (typeof val !== 'string') return val;
    return val
      .replace(LEGACY_ASSET_SLASH_RE, '/assets/shimogy/')
      .replace(LEGACY_ASSET_BARE_RE, 'assets/shimogy/')
      .replace(/grocery_3e5981e4\.PNG/g, 'grocery_3e5981e4.jpg')
      .replace(/(logo2_be71428a\.jpg|logobg_263a028d\.png|logo_0d5f0bde\.jpg|logobg_e003f953\.jpg)/g, 'shimogy_app_logo.jpg');
  }

  function isMdOrAdminRole(role) {
    var r = String(role || '').toLowerCase();
    return r === 'admin' || r === 'md_board';
  }

  function normalizeDeptKey(role) {
    var r = String(role || '').trim().toLowerCase();
    if (r === 'admin' || r === 'md_board' || r === 'md' || r === 'board') return 'md_board';
    if (r === 'tech' || r === 'marketing' || r === 'tech_market' || r === 'tech_marketing') return 'tech_market';
    return r;
  }

  function createSeedDb() {
    return {
      nextId: 100,
      settings: {
        company_name: 'SHIMOGY Investment Group Ltd',
        short_name: 'SHIMOGY',
        slogan: 'Partners for Life',
        registration_info: 'Registered Investment & Community Savings Group | Kawempe Tula, Kampala, Uganda',
        phone_primary: '+256 752 259 416',
        phone_secondary: '+256 746 788 042',
        whatsapp_number: '256752259416',
        email: 'shimogygroup@gmail.com',
        address: 'Kawempe Tula, Kampala, Uganda',
        working_hours: 'Monday - Saturday: 8:00 AM - 6:00 PM EAT (Sunday: Closed)',
        social_facebook: 'https://www.facebook.com/share/r/1CR2Q4xdwC/',
        social_tiktok: 'https://tiktok.com/@shimogygroup.com',
        social_youtube: 'https://youtube.com/@shimogygroup',
        social_instagram: 'https://www.instagram.com/shimogygroup',
        logo_url: 'assets/shimogy/shimogy_app_logo.jpg',
        about_mission: 'To offer smart and profitable investment opportunities with simplified financial solutions to all our local and international clients.',
        about_vision: 'To lead a positive financial transformation through smart investments and simplified financial solutions across the globe.',
        about_story: 'SHIMOGY Investment Group Ltd is a Kampala-based investment and community savings organization operating from Kawempe Tula. Founded in 2025, we structure local business ventures, savings accounts, rotating community cycles, and client financing with transparent reporting.',
        stats_members: '200+',
        stats_capital: 'UGX 50M+',
        stats_years: 'Since 2025',
        stats_hours: 'Mon - Sat, 8AM - 6PM',
        risk_disclosure: 'All investments carry operational and market risk. Projected returns are estimates based on business cycle performance and are not unconditionally guaranteed.',
        age_consent_policy: 'Account holders must be at least 18 years old. Savings accounts for minors under 18 require verified parent or legal guardian consent and supervision.',
        quick_updates_ticker: 'Welcome to SHIMOGY Investment Group Ltd — Explore active community savings cycles, structured investment plans, and client accounts in Kawempe Tula, Kampala. Contact Operations via WhatsApp for daily guidance.'
      },
      admins: [
        { id: 1, email: 'admin@shimogy.com', name: 'SHIMOGY Managing Director & Board', role: 'md_board', approval_limit: 0, is_active: 1, staff_code: 'STF-MD-001', passHash: '' },
        { id: 2, email: 'maleham06@gmail.com', name: 'SHIMOGY Administrator', role: 'admin', approval_limit: 0, is_active: 1, staff_code: 'STF-ADM-002', passHash: '' },
        { id: 3, email: 'mal77ham@gmail.com', name: 'SHIMOGY Administrator', role: 'admin', approval_limit: 0, is_active: 1, staff_code: 'STF-ADM-003', passHash: '' },
        { id: 4, email: 'operations@shimogy.com', name: 'SHIMOGY Operations Officer', role: 'operations', approval_limit: 0, is_active: 1, staff_code: 'STF-OPS-001', passHash: '' },
        { id: 5, email: 'manager@shimogy.com', name: 'SHIMOGY Manager Approver', role: 'manager', approval_limit: 0, is_active: 1, staff_code: 'STF-MGR-001', passHash: '' },
        { id: 6, email: 'finance@shimogy.com', name: 'SHIMOGY Finance Officer', role: 'finance', approval_limit: 0, is_active: 1, staff_code: 'STF-FIN-001', passHash: '' },
        { id: 7, email: 'tech@shimogy.com', name: 'SHIMOGY Tech & Marketing Lead', role: 'tech_market', approval_limit: 0, is_active: 1, staff_code: 'STF-TCH-001', passHash: '' }
      ],
      sessions: {},
      passwordResetTokens: [],
      heroSlides: [
        {
          id: 1,
          badge_text: 'Kawempe Tula, Kampala · Established 2025',
          title: 'Structured Investments for Steady Financial Growth',
          subtitle: 'Participate in vetted local business ventures, transparent savings accounts, and community saving cycles managed by our Kampala operations team.',
          cta_text: 'Explore Investment Plans',
          cta_link: 'investments.html',
          image_url: 'assets/shimogy/partnership_65dac3a6.jpg',
          image_alt: 'Business partners shaking hands over a structured investment partnership agreement',
          sort_order: 1,
          is_active: 1
        },
        {
          id: 2,
          badge_text: 'Transparent Portfolio Tracking',
          title: 'Real-Time Visibility Into Every Shilling You Invest',
          subtitle: 'Monitor your active plans, fixed savings accounts, cycle schedules, and loan balances from your secure client portal at any time.',
          cta_text: 'Open Client Portal',
          cta_link: 'dashboard.html',
          image_url: 'assets/shimogy/graph_ddbd7244.jpg',
          image_alt: 'Financial growth chart and portfolio analytics presentation',
          sort_order: 2,
          is_active: 1
        },
        {
          id: 3,
          badge_text: 'Community & Enterprise Financing',
          title: 'Savings Accounts and Rotating Cycles Built on Trust',
          subtitle: 'Choose a flexible Current Account, earn 7% annual interest on a Fixed Account, or join a structured community savings cycle.',
          cta_text: 'View Savings Options',
          cta_link: 'savings.html',
          image_url: 'assets/shimogy/restaurant_ad866c9e.jpg',
          image_alt: 'Active Ugandan hospitality venture supported by SHIMOGY Investment Group',
          sort_order: 3,
          is_active: 1
        }
      ],
      testimonials: [
        {
          id: 1,
          client_name: 'Nansikombi Josephine',
          role: 'Verified Client',
          location: 'Kampala, Uganda',
          quote: 'Shimogy Investment Group has helped me work toward my financial goals through structured investment opportunities and fair lending terms.',
          photo_url: 'assets/shimogy/josephine_a1a0850e.jpg',
          photo_alt: 'Portrait of SHIMOGY client Nansikombi Josephine outdoors in Kampala',
          sort_order: 1,
          is_active: 1
        },
        {
          id: 2,
          client_name: 'Namala Florence',
          role: 'Verified Client',
          location: 'Mbarara, Uganda',
          quote: 'I save with Shimogy Investment Group from Mbarara. The structured savings cycles helped me build consistent saving habits.',
          photo_url: 'assets/shimogy/Namala_406c7774.jpg',
          photo_alt: 'Portrait of SHIMOGY client Namala Florence at a local retail outlet',
          sort_order: 2,
          is_active: 1
        },
        {
          id: 3,
          client_name: 'Mbabali Patrick',
          role: 'Verified Investor',
          location: 'Kawempe, Kampala',
          quote: 'Transparency is what sets SHIMOGY apart. My client dashboard reflects every contribution clearly, and I have reinvested across multiple cycles.',
          photo_url: 'assets/shimogy/patrick_ebf0c1be.jpg',
          photo_alt: 'Portrait of SHIMOGY investor Mbabali Patrick',
          sort_order: 3,
          is_active: 1
        }
      ],
      plans: [
        {
          id: 1,
          name: "Men's Hair Salon",
          price: 200000,
          expected_return: 250000,
          duration: '30 Days',
          risk: 'Low',
          risk_level: 1,
          description: 'Participate in an active Kampala grooming and barbershop enterprise with consistent daily customer flow.',
          image_url: 'assets/shimogy/saloon_90076cb0.jpg',
          image_alt: "Modern men's hair salon interior with barber stations and mirrors",
          slots_left: 5,
          status: 'available',
          badge: 'New'
        },
        {
          id: 2,
          name: 'Poultry Farm',
          price: 500000,
          expected_return: 700000,
          duration: '60 Days',
          risk: 'Low',
          risk_level: 1,
          description: 'Structured agricultural cycle supporting managed poultry production and regional supply.',
          image_url: 'assets/shimogy/poultry_4e5861c3.jpg',
          image_alt: 'Managed poultry farm housing healthy laying hens in Uganda',
          slots_left: 3,
          status: 'available',
          badge: 'Popular'
        },
        {
          id: 3,
          name: 'Restaurant Enterprise',
          price: 500000,
          expected_return: 700000,
          duration: '45 Days',
          risk: 'Medium',
          risk_level: 2,
          description: 'Working capital allocation for established catering and dining operations in Kampala.',
          image_url: 'assets/shimogy/restaurant_ad866c9e.jpg',
          image_alt: 'Prepared dining tables at an outdoor restaurant venue',
          slots_left: 4,
          status: 'available',
          badge: 'Trending'
        },
        {
          id: 4,
          name: 'Grocery Store',
          price: 800000,
          expected_return: 1200000,
          duration: '60 Days',
          risk: 'Medium',
          risk_level: 2,
          description: 'Inventory expansion for high-turnover fresh produce and household grocery retail.',
          image_url: 'assets/shimogy/grocery_3e5981e4.jpg',
          image_alt: 'Fresh produce and grocery retail store display shelves',
          slots_left: 2,
          status: 'available',
          badge: 'Featured'
        },
        {
          id: 5,
          name: 'Transport Business',
          price: 1000000,
          expected_return: 1500000,
          duration: '90 Days',
          risk: 'High',
          risk_level: 3,
          description: 'Commercial passenger and logistics vehicle operations along high-demand Kampala corridors.',
          image_url: 'assets/shimogy/transport_459a1a5e.jpg',
          image_alt: 'Commercial passenger transport vehicles operating in Kampala',
          slots_left: 1,
          status: 'available',
          badge: 'Trending'
        },
        {
          id: 6,
          name: 'Modern Construction',
          price: 2500000,
          expected_return: 3500000,
          duration: '120 Days',
          risk: 'Low',
          risk_level: 1,
          description: 'Materials supply and project financing for vetted residential and commercial construction contracts.',
          image_url: 'assets/shimogy/partnership_65dac3a6.jpg',
          image_alt: 'Project partnership agreement for commercial development',
          slots_left: 2,
          status: 'available',
          badge: ''
        }
      ],
      publicCycles: [
        {
          id: 1,
          name: 'Group 1 - Kawempe Savers',
          contribution: 3000,
          payout_duration: 'Weekly',
          description: 'Accessible entry-level weekly contribution cycle designed for steady community saving.',
          image_url: 'assets/shimogy/partnership_65dac3a6.jpg',
          image_alt: 'Kawempe Savers community savings cycle partnership',
          status: 'Active'
        },
        {
          id: 2,
          name: 'Group 2 - Weekly Builders',
          contribution: 5000,
          payout_duration: 'Weekly',
          description: 'Weekly group savings cycle helping clients accumulate capital for personal projects.',
          image_url: 'assets/shimogy/graph_ddbd7244.jpg',
          image_alt: 'Weekly Builders financial planning and savings progress chart',
          status: 'Active'
        },
        {
          id: 3,
          name: 'Group 3 - Bwaise United',
          contribution: 10000,
          payout_duration: 'Weekly',
          description: 'Mid-tier rotational savings circle tailored for small business owners and traders.',
          image_url: 'assets/shimogy/grocery_3e5981e4.jpg',
          image_alt: 'Bwaise United small business traders savings group',
          status: 'Active'
        },
        {
          id: 4,
          name: 'Group 4 - Kampala Trust',
          contribution: 50000,
          payout_duration: 'Monthly',
          description: 'Monthly structured contribution cycle for larger target payouts and business expansion.',
          image_url: 'assets/shimogy/restaurant_ad866c9e.jpg',
          image_alt: 'Kampala Trust monthly savings circle',
          status: 'Active'
        }
      ],
      updates: [
        {
          id: 1,
          title: 'New Client Portal & Transparent Portfolio Tracking',
          category: 'news',
          excerpt: 'Clients can now view active investments, fixed accounts, loans, and cycle schedules in real time.',
          detail: 'Our upgraded portal connects directly to our central operations database, ensuring every newly recorded investment plan, Fixed Account deposit, loan approval, and cycle payout schedule appears promptly in your client dashboard.',
          image_url: 'assets/shimogy/graph_ddbd7244.jpg',
          image_alt: 'Portfolio growth and digital client tracking dashboard overview',
          published_date: '2026-11-10',
          status: 'published'
        },
        {
          id: 2,
          title: 'Fixed Account Annual Interest & Loan Equivalency',
          category: 'tip',
          excerpt: 'Earn 7% annual interest on Fixed Accounts and qualify for up to 85% fixed equivalency loans.',
          detail: 'Clients holding an active Fixed Account benefit from 7% annual interest paid at the end of the fixed duration with zero monthly fees, plus eligibility for a client loan up to 85% of their fixed deposit balance.',
          image_url: 'assets/shimogy/partnership_65dac3a6.jpg',
          image_alt: 'Fixed account savings and client financing partnership',
          published_date: '2026-11-02',
          status: 'published'
        },
        {
          id: 3,
          title: 'Poultry & Hospitality Cycles Open for Q4',
          category: 'event',
          excerpt: 'Operations Team has verified new slots across Poultry Farm and Restaurant Enterprise cycles.',
          detail: 'Our Kawempe operations team conducts physical site checks before opening new investment slots. Interested clients can submit a slot request online and finalize verification directly with our office.',
          image_url: 'assets/shimogy/poultry_4e5861c3.jpg',
          image_alt: 'Poultry farm operation monitored by SHIMOGY operations team',
          published_date: '2026-10-24',
          status: 'published'
        },
        {
          id: 4,
          title: 'Youth & Guardian-Supervised Savings Guidance',
          category: 'story',
          excerpt: 'How families in Kampala are using structured savings to prepare for school fees and household goals.',
          detail: 'With verified parent or legal guardian consent, families can build disciplined savings habits for education and long-term milestones while maintaining full transparency through our Kawempe office.',
          image_url: 'assets/shimogy/Namala_406c7774.jpg',
          image_alt: 'SHIMOGY client Namala Florence sharing her savings journey',
          published_date: '2026-10-12',
          status: 'published'
        }
      ],
      members: [
        {
          id: 1,
          name: 'Nansikombi Josephine',
          phone: '0752259416',
          email: 'josephine@example.com',
          group_name: 'Group 1 - Kawempe Savers',
          balance: 750000,
          total_invested: 500000,
          status: 'active',
          passHash: hashLocalPassword('9416'),
          age_verified: 1,
          guardian_name: ''
        }
      ],
      investments: [
        {
          id: 1,
          member_id: 1,
          member_phone: '0752259416',
          member_name: 'Nansikombi Josephine',
          plan_name: 'Poultry Farm',
          amount: 500000,
          expected_return: 700000,
          duration: '60 Days',
          returns_date: addDaysToISO(todayISO(), 45),
          status: 'active',
          created_at: '2026-10-15 10:00:00'
        }
      ],
      savings: [
        {
          id: 1,
          member_id: 1,
          member_phone: '0752259416',
          member_name: 'Nansikombi Josephine',
          account_type: 'Fixed Account',
          balance: 250000,
          open_date: '2026-09-20',
          status: 'Locked',
          created_at: '2026-09-20 09:00:00'
        }
      ],
      loans: [
        {
          id: 1,
          member_id: 1,
          member_phone: '0752259416',
          member_name: 'Nansikombi Josephine',
          amount: 150000,
          purpose: 'Stock replenishment',
          duration: '30 days',
          interest_rate: '10%',
          status: 'active',
          request_date: todayISO(),
          return_date: addDaysToISO(todayISO(), 21),
          created_at: nowISO()
        }
      ],
      memberCycles: [
        {
          id: 1,
          member_id: 1,
          member_phone: '0752259416',
          member_name: 'Nansikombi Josephine',
          cycle_name: 'Group 1 - Kawempe Savers',
          contribution: 3000,
          payout_duration: 'Weekly',
          number_of_members: 8,
          cycle_number: 4,
          cycle_type: 'public',
          join_date: addDaysToISO(todayISO(), -14),
          status: 'active',
          created_at: nowISO()
        }
      ],
      requests: [],
      deletionRequests: [],
      cycleExitRequests: [],
      clientNotifications: [],
      passwordChanges: [],
      servicesCatalogue: [
        { code: 'secure_savings', name: 'Secure Savings', category: 'financial', description: 'Current, Fixed (7% p.a.), and Mandatory Savings accounts.', reporting_category: 'Savings Portfolio', changes_balance: 1, is_active: 1, sort_order: 1 },
        { code: 'smart_loans', name: 'Smart Loans', category: 'financial', description: 'Member credit facilities with transparent 10% flat terms.', reporting_category: 'Loan Portfolio', changes_balance: 1, is_active: 1, sort_order: 2 },
        { code: 'smart_investments', name: 'Smart Investment Opportunities', category: 'financial', description: 'Structured business slot investments across vetted Ugandan enterprises.', reporting_category: 'Investment Portfolio', changes_balance: 1, is_active: 1, sort_order: 3 },
        { code: 'saving_cycles', name: 'Saving Cycles', category: 'financial', description: 'Rotating community and custom savings circles with scheduled payouts.', reporting_category: 'Cycles Portfolio', changes_balance: 1, is_active: 1, sort_order: 4 },
        { code: 'business_consultation', name: 'Business Consultation', category: 'advisory', description: 'Dedicated SME financial structuring, cash-flow planning, and operational advisory.', reporting_category: 'Business Consultation', changes_balance: 0, is_active: 1, sort_order: 5 },
        { code: 'business_partnership', name: 'Business Partnership', category: 'advisory', description: 'Joint venture co-investment, supplier partnerships, and structured growth alliances.', reporting_category: 'Business Partnership', changes_balance: 0, is_active: 1, sort_order: 6 }
      ],
      routingRules: [
        { transaction_type: 'savings_deposit', service_code: 'secure_savings', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 1 },
        { transaction_type: 'savings_withdrawal', service_code: 'secure_savings', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 0 },
        { transaction_type: 'loan_disbursement', service_code: 'smart_loans', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 0 },
        { transaction_type: 'loan_repayment', service_code: 'smart_loans', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 1 },
        { transaction_type: 'investment_contribution', service_code: 'smart_investments', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 1 },
        { transaction_type: 'investment_return', service_code: 'smart_investments', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 0 },
        { transaction_type: 'cycle_contribution', service_code: 'saving_cycles', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 1 },
        { transaction_type: 'cycle_payout', service_code: 'saving_cycles', requires_manager_approval: 1, requires_finance_execution: 1, allow_teller_intake_ref: 0 }
      ],
      accounts: [
        { id: 1, account_number: 'SIG-0202-0001-0001', member_id: 1, member_phone: '0752259416', member_name: 'Nansikombi Josephine', product_type: 'Secure Savings', status: 'ACTIVE', balance: 620000, opened_by: 'SHIMOGY System', approved_by: 'SHIMOGY Admin', activated_at: nowISO(), created_at: nowISO() }
      ],
      accountApplications: [],
      transactionRequests: [],
      financeExecutions: [],
      ledgerEntries: [],
      receipts: [],
      reversals: [],
      advisoryEnquiries: [],
      commConsent: [
        { id: 1, phone: '0752259416', member_id: 1, member_name: 'Nansikombi Josephine', sms_opt_in: 1, whatsapp_opt_in: 0, promotional_opt_in: 1, preferred_channel: 'SMS', opted_out: 0, updated_at: nowISO() }
      ],
      templates: [
        { id: 1, template_code: 'TX_RECEIPT_NOTICE', version: 1, title: 'Official Transaction Receipt Notice', category: 'transaction_notice', channel: 'SMS', body: 'SHIMOGY: Dear {name}, your {service} ({type}) of UGX {amount} has been processed. Receipt: {receipt}.', is_active: 1 },
        { id: 2, template_code: 'ACCOUNT_WELCOME', version: 1, title: 'Account Activation Welcome', category: 'account_welcome', channel: 'SMS', body: 'Welcome to SHIMOGY Investment Group, {name}. Your {product} account ({account_number}) is now active.', is_active: 1 },
        { id: 3, template_code: 'LOAN_REMINDER', version: 1, title: 'Loan Due Reminder', category: 'payment_demand', channel: 'SMS', body: 'SHIMOGY Reminder: Dear {name}, your loan installment is scheduled for {due_date}. Contact Kawempe Tula Operations for assistance.', is_active: 1 }
      ],
      campaigns: [],
      deliveries: [],
      auditEvents: [],
      boardRoomMessages: [],
      scheduledAppointments: [],
      internalExpenses: [],
      staffTasks: [],
      opsLimits: { finance_simple_tx_limit: 1000000, manager_expense_limit: 1000000 }
    };
  }

  function normalizeLoadedDb(db) {
    if (!Array.isArray(db.cycleExitRequests)) db.cycleExitRequests = [];
    if (!Array.isArray(db.clientNotifications)) db.clientNotifications = [];
    if (!Array.isArray(db.passwordChanges)) db.passwordChanges = [];
    if (!Array.isArray(db.servicesCatalogue)) db.servicesCatalogue = createSeedDb().servicesCatalogue;
    if (!Array.isArray(db.routingRules)) db.routingRules = createSeedDb().routingRules;
    if (!Array.isArray(db.accounts)) db.accounts = [];
    if (!Array.isArray(db.accountApplications)) db.accountApplications = [];
    var sigAccRe = /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i;
    var accRemap = {};
    db.accounts.forEach(function (a) {
      if (a && a.account_number && !sigAccRe.test(String(a.account_number))) {
        var oldNo = String(a.account_number);
        var nextNo = generateSigAccountNumberLoc(db, a.product_type || '');
        accRemap[oldNo] = nextNo;
        a.account_number = nextNo;
      }
    });
    if (Object.keys(accRemap).length) {
      db.accountApplications.forEach(function (ap) {
        if (ap && ap.generated_account_number && accRemap[ap.generated_account_number]) {
          ap.generated_account_number = accRemap[ap.generated_account_number];
        }
      });
    }
    if (!Array.isArray(db.transactionRequests)) db.transactionRequests = [];
    if (!Array.isArray(db.financeExecutions)) db.financeExecutions = [];
    if (!Array.isArray(db.ledgerEntries)) db.ledgerEntries = [];
    if (!Array.isArray(db.receipts)) db.receipts = [];
    if (!Array.isArray(db.reversals)) db.reversals = [];
    if (!Array.isArray(db.advisoryEnquiries)) db.advisoryEnquiries = [];
    if (!Array.isArray(db.commConsent)) db.commConsent = [];
    if (!Array.isArray(db.templates)) db.templates = createSeedDb().templates;
    if (!Array.isArray(db.campaigns)) db.campaigns = [];
    if (!Array.isArray(db.deliveries)) db.deliveries = [];
    if (!Array.isArray(db.auditEvents)) db.auditEvents = [];
    if (!Array.isArray(db.boardRoomMessages)) db.boardRoomMessages = [];
    if (!Array.isArray(db.scheduledAppointments)) db.scheduledAppointments = [];
    if (!Array.isArray(db.internalExpenses)) db.internalExpenses = [];
    if (!Array.isArray(db.staffTasks)) db.staffTasks = [];
    if (!db.opsLimits || typeof db.opsLimits !== 'object') {
      db.opsLimits = { finance_simple_tx_limit: 1000000, manager_expense_limit: 1000000 };
    }
    if (!Array.isArray(db.passwordResetTokens)) db.passwordResetTokens = [];
    if (db.settings && typeof db.settings.logo_url === 'string') {
      db.settings.logo_url = migrateAssetPathStr(db.settings.logo_url);
    }
    if (Array.isArray(db.admins)) {
      db.admins.forEach(function (adm) {
        if (typeof adm.pass === 'string') {
          var legacyPass = adm.pass;
          delete adm.pass;
          if (!adm.passHash) {
            adm.passHash = legacyPass && legacyPass !== 'shimogy123' ? hashLocalPassword(legacyPass) : '';
          }
        }
        if (adm.passHash === undefined) adm.passHash = '';
      });
    }
    if (Array.isArray(db.members)) {
      db.members.forEach(function (mem) {
        if (typeof mem.pass === 'string') {
          if (!mem.passHash && mem.pass) mem.passHash = hashLocalPassword(mem.pass);
          delete mem.pass;
        }
      });
    }
    if (Array.isArray(db.heroSlides)) {
      db.heroSlides.forEach(function (sl) {
        if (sl.image_url) sl.image_url = migrateAssetPathStr(sl.image_url);
      });
    }
    if (Array.isArray(db.testimonials)) {
      db.testimonials.forEach(function (t) {
        if (t.photo_url) t.photo_url = migrateAssetPathStr(t.photo_url);
      });
    }
    if (Array.isArray(db.plans)) {
      db.plans.forEach(function (p) {
        if (p.image_url) p.image_url = migrateAssetPathStr(p.image_url);
      });
    }
    if (Array.isArray(db.publicCycles)) {
      db.publicCycles.forEach(function (c) {
        if (c.image_url) c.image_url = migrateAssetPathStr(c.image_url);
      });
    }
    if (Array.isArray(db.updates)) {
      db.updates.forEach(function (u) {
        if (u.image_url) u.image_url = migrateAssetPathStr(u.image_url);
      });
    }
    if (Array.isArray(db.investments)) {
      db.investments.forEach(function (inv) {
        if (!inv.returns_date) inv.returns_date = computeReturnsDate(inv.created_at || todayISO(), inv.duration || '60 Days');
      });
    }
    if (Array.isArray(db.savings)) {
      db.savings.forEach(function (sav) {
        sav.status = normalizeSavingsStatus(sav.account_type, sav.status);
      });
    }
    if (Array.isArray(db.loans)) {
      db.loans.forEach(function (ln) {
        if (!ln.return_date) ln.return_date = computeLoanReturnDate(ln.request_date || todayISO(), ln.duration || '30 days');
      });
    }
    if (Array.isArray(db.memberCycles)) {
      db.memberCycles.forEach(function (cy) {
        if (!cy.cycle_number) cy.cycle_number = 1;
        if (!cy.cycle_type) cy.cycle_type = 'public';
      });
    }
    return db;
  }

  function loadDb() {
    var raw = '';
    try {
      raw = localStorage.getItem(DB_KEY) || '';
    } catch (_e) {
      raw = memoryDbJson;
    }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.settings && Array.isArray(parsed.plans)) {
          return normalizeLoadedDb(parsed);
        }
      } catch (_err) {}
    }
    var seed = createSeedDb();
    saveDb(seed);
    return seed;
  }

  function saveDb(db) {
    var serialized = JSON.stringify(db);
    memoryDbJson = serialized;
    try {
      localStorage.setItem(DB_KEY, serialized);
    } catch (_e) {}
  }

  function nextId(db) {
    db.nextId = (db.nextId || 100) + 1;
    return db.nextId;
  }

  function makeToken(prefix) {
    return prefix + '_' + randomHex(20);
  }

  function getSession(db, headers) {
    var auth = (headers && (headers.Authorization || headers.authorization)) || '';
    var token = auth.indexOf('Bearer ') === 0 ? auth.slice(7).trim() : '';
    if (!token || !db.sessions) return null;
    return db.sessions[token] || null;
  }

  function resolveSigSvc4Loc(productType) {
    var pt = String(productType || '').toLowerCase();
    if (pt.indexOf('invest') !== -1) return '0201';
    if (pt.indexOf('loan') !== -1) return '0203';
    if (pt.indexOf('cycle') !== -1) return '0204';
    return '0202';
  }

  function generateSigAccountNumberLoc(db, productType) {
    var svc4 = resolveSigSvc4Loc(productType);
    var used = {};
    var maxGrp = 1;
    var maxSeq = 0;
    var re = new RegExp('^SIG-' + svc4 + '-([0-9]{4})-([0-9]{4})$', 'i');
    var scan = function (val) {
      var s = String(val || '').trim().toUpperCase();
      if (!s) return;
      used[s] = true;
      var m = s.match(re);
      if (m) {
        var g = Number(m[1]), q = Number(m[2]);
        if (g > maxGrp || (g === maxGrp && q > maxSeq)) { maxGrp = g; maxSeq = q; }
      }
    };
    (db.accounts || []).forEach(function (a) { scan(a.account_number); });
    (db.accountApplications || []).forEach(function (ap) { scan(ap.generated_account_number); });
    var grp = maxGrp || 1;
    var seq = maxSeq + 1;
    if (seq > 9999) { grp += 1; seq = 1; }
    var cand = 'SIG-' + svc4 + '-' + String(grp).padStart(4, '0') + '-' + String(seq).padStart(4, '0');
    while (used[cand]) {
      seq += 1;
      if (seq > 9999) { grp += 1; seq = 1; }
      cand = 'SIG-' + svc4 + '-' + String(grp).padStart(4, '0') + '-' + String(seq).padStart(4, '0');
    }
    return cand;
  }

  function jsonResp(status, data) {
    var text = JSON.stringify(data);
    return {
      ok: status >= 200 && status < 300,
      status: status,
      headers: {
        get: function (name) {
          if (String(name).toLowerCase() === 'content-type') return 'application/json';
          return '';
        }
      },
      json: function () { return Promise.resolve(data); },
      text: function () { return Promise.resolve(text); },
      blob: function () { return Promise.resolve(new Blob([text], { type: 'application/json;charset=utf-8' })); },
      arrayBuffer: function () { return Promise.resolve(new TextEncoder().encode(text).buffer); }
    };
  }

  function sanitizeMember(m) {
    var copy = Object.assign({}, m);
    delete copy.pass;
    delete copy.passHash;
    delete copy.password_hash;
    delete copy.pg_pass_hash;
    return copy;
  }

  function belongsToMemberRow(row, mRow) {
    if (row.member_id !== null && row.member_id !== undefined) {
      return Number(row.member_id) === Number(mRow.id);
    }
    var mNorm = normalizePhone(mRow.phone || '');
    var rNorm = normalizePhone(row.member_phone || '');
    return Boolean(mNorm && rNorm && mNorm === rNorm);
  }

  function resolveMemberStandalone(dbObj, identInput, fallbackName) {
    var raw = String(identInput || '').trim();
    var isEmail = raw.indexOf('@') !== -1;
    var norm = isEmail ? '' : normalizePhone(raw);
    var m = dbObj.members.find(function (x) {
      if (isEmail) return String(x.email || '').trim().toLowerCase() === raw.toLowerCase();
      return normalizePhone(x.phone) === norm || x.phone === raw;
    });
    return {
      found: Boolean(m),
      isEmail: isEmail,
      memberId: m ? m.id : null,
      memberPhone: m ? m.phone : norm,
      memberName: String(fallbackName || (m ? m.name : '')).trim() || 'Client',
      memberRow: m || null
    };
  }

  function handleStandaloneApi(url, options) {
    var opts = options || {};
    var method = String(opts.method || 'GET').toUpperCase();
    var pathOnly = String(url || '').split('?')[0];
    var headers = opts.headers || {};
    var body = {};
    if (opts.body && typeof opts.body === 'string') {
      try { body = JSON.parse(opts.body); } catch (_e) { body = {}; }
    }

    var db = loadDb();

    if (pathOnly === '/api/health') {
      return jsonResp(200, { status: 'ok', mode: 'standalone' });
    }

    if (pathOnly === '/api/pwa/vapid-public-key' && method === 'GET') {
      return jsonResp(200, { publicKey: '', enabled: false, mode: 'standalone' });
    }

    if ((pathOnly === '/api/pwa/subscribe' || pathOnly === '/api/pwa/unsubscribe') && method === 'POST') {
      return jsonResp(200, { success: true, mode: 'standalone' });
    }

    if (pathOnly === '/api/member/pwa-test' && method === 'POST') {
      var ptSess = getSession(db, headers);
      if (!ptSess || ptSess.role !== 'member') {
        return jsonResp(401, { error: 'Authentication required.' });
      }
      return jsonResp(200, { success: true, delivered: 1 });
    }

    if (pathOnly === '/api/site-data' && method === 'GET') {
      return jsonResp(200, {
        settings: db.settings,
        heroSlides: db.heroSlides.filter(function (s) { return s.is_active !== 0; }).sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }),
        testimonials: db.testimonials.filter(function (t) { return t.is_active !== 0; }).sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }),
        plans: db.plans.slice().sort(function (a, b) { return (a.price || 0) - (b.price || 0); }),
        publicCycles: db.publicCycles.slice(),
        updates: db.updates.slice().sort(function (a, b) { return String(b.published_date || '').localeCompare(String(a.published_date || '')); }),
        servicesCatalogue: (db.servicesCatalogue || []).filter(function (sv) { return sv.is_active !== 0; })
      });
    }

    if (pathOnly === '/api/enquiries' && method === 'POST') {
      var svcType = String(body.service_type || '').trim().toLowerCase();
      if (svcType !== 'business_consultation' && svcType !== 'business_partnership') {
        return jsonResp(400, { error: 'Service type must be business_consultation or business_partnership.' });
      }
      if (!body.applicant_name || !body.applicant_phone || !body.age_confirmed) {
        return jsonResp(400, { error: 'Full name, phone number, and consent confirmation are required.' });
      }
      var eId = nextId(db);
      var enqCode = 'ENQ-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4);
      db.advisoryEnquiries.unshift({
        id: eId,
        enquiry_code: enqCode,
        service_type: svcType,
        reporting_category: svcType === 'business_partnership' ? 'Business Partnership' : 'Business Consultation',
        applicant_name: String(body.applicant_name).trim(),
        applicant_phone: normalizePhone(body.applicant_phone),
        applicant_email: String(body.applicant_email || '').trim(),
        organization_name: String(body.organization_name || '').trim(),
        summary: String(body.summary || body.scope || '').trim(),
        status: 'NEW',
        assigned_staff_name: '',
        created_at: nowISO(),
        updated_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, { success: true, id: eId, enquiry_code: enqCode, service_type: svcType, status: 'NEW', balance_impact: 0 });
    }

    if (pathOnly === '/api/requests' && method === 'POST') {
      if (!body.request_type || !body.applicant_name || !body.applicant_phone) {
        return jsonResp(400, { error: 'Full name, phone number, and request type are required.' });
      }
      if (!body.age_confirmed) {
        return jsonResp(400, { error: 'Age verification or parent/guardian consent confirmation is required.' });
      }
      var id = nextId(db);
      db.requests.unshift({
        id: id,
        request_type: String(body.request_type),
        applicant_name: String(body.applicant_name).trim(),
        applicant_phone: normalizePhone(body.applicant_phone),
        details_json: JSON.stringify(body.details || {}),
        age_confirmed: 1,
        guardian_name: String(body.guardian_name || '').trim(),
        status: 'pending',
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, { id: id, status: 'pending' });
    }

    if (pathOnly === '/api/deletion-requests' && method === 'POST') {
      if (!body.full_name || !body.phone) {
        return jsonResp(400, { error: 'Full name and registered phone number are required to verify your deletion request.' });
      }
      var delId = nextId(db);
      db.deletionRequests.unshift({
        id: delId,
        full_name: String(body.full_name).trim(),
        phone: normalizePhone(body.phone),
        email: String(body.email || '').trim(),
        reason: String(body.reason || '').trim(),
        status: 'pending',
        requested_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, {
        id: delId,
        message: 'Your data deletion request has been logged. Our compliance team will process and confirm removal within 72 hours.'
      });
    }

    if (pathOnly === '/api/public/client-signup' && method === 'POST') {
      var sgName = String(body.full_legal_name || body.full_name || body.name || '').trim().slice(0, 140);
      var sgPhone = normalizePhone(body.primary_phone || body.phone || '');
      var sgEmail = String(body.email || '').trim().toLowerCase().slice(0, 160);
      var sgLoc = String(body.address_location || body.location || '').trim().slice(0, 180);
      var sgPass = String(body.password || '');
      var sgConf = String(body.confirm_password !== undefined ? body.confirm_password : (body.confirmPassword || sgPass));
      var sgProv = String(body.auth_provider || 'password').toLowerCase() === 'google' ? 'google' : 'password';
      if (sgName.length < 2 || !sgPhone || !sgLoc || !sgEmail || sgEmail.indexOf('@') === -1) {
        return jsonResp(400, { error: 'Full legal name, phone number, email address, and residential location are required.' });
      }
      if (!body.terms_accepted && !body.age_confirmed) {
        return jsonResp(400, { error: 'Please accept terms and age verification before creating an account.' });
      }
      if (sgProv !== 'google' || sgPass) {
        if (sgPass.length < 6) return jsonResp(400, { error: 'Password must be at least 6 characters long.' });
        if (sgPass !== sgConf) return jsonResp(400, { error: 'Password and confirm password do not match.' });
      }
      if (db.members.some(function (m) { return normalizePhone(m.phone) === sgPhone || (sgEmail && String(m.email || '').toLowerCase() === sgEmail); })) {
        return jsonResp(409, { error: 'An active client account already exists with this phone or email. Please sign in instead.' });
      }
      var dupPending = (db.accountApplications || []).find(function (a) {
        return (normalizePhone(a.primary_phone) === sgPhone || (sgEmail && String(a.email || '').toLowerCase() === sgEmail)) && a.status !== 'REJECTED' && a.status !== 'ACTIVE';
      });
      if (dupPending) {
        return jsonResp(409, { error: 'You already have a pending signup application (' + dupPending.application_code + '). Current status: ' + dupPending.status });
      }
      var sgCode = 'ACC-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4);
      db.accountApplications = db.accountApplications || [];
      db.accountApplications.unshift({
        id: nextId(db),
        application_code: sgCode,
        full_legal_name: sgName,
        primary_phone: sgPhone,
        email: sgEmail,
        address_location: sgLoc,
        national_id: String(body.national_id || '').trim().slice(0, 60),
        occupation: String(body.occupation || '').trim().slice(0, 100),
        product_type: String(body.product_type || 'Secure Savings').trim(),
        passHash: hashLocalPassword(sgPass || randomHex(8)),
        auth_provider: sgProv,
        signup_source: 'self_signup',
        review_feedback: 'Submitted by client — awaiting Admin review.',
        status: 'PENDING_MANAGER',
        created_by_id: 0,
        created_by_name: sgName + ' (Self-Signup)',
        opening_balance: 0,
        created_at: nowISO(),
        updated_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, {
        success: true,
        application_code: sgCode,
        status: 'PENDING_MANAGER',
        message: 'Signup (' + sgCode + ') sent to the SHIMOGY Admin Dashboard for approval.'
      });
    }

    if (pathOnly === '/api/public/signup-status' && method === 'GET') {
      var stId = '';
      try {
        var qs2 = url.indexOf('?') !== -1 ? url.slice(url.indexOf('?') + 1) : '';
        stId = String(new URLSearchParams(qs2).get('identifier') || '').trim();
      } catch (_e) {}
      if (!stId) return jsonResp(400, { error: 'Enter your phone number or email to check signup status.' });
      var stPh = normalizePhone(stId);
      var stApp = (db.accountApplications || []).find(function (a) {
        return normalizePhone(a.primary_phone) === stPh || String(a.email || '').toLowerCase() === stId.toLowerCase();
      });
      if (!stApp) return jsonResp(404, { error: 'No matching client signup application was found.' });
      return jsonResp(200, {
        application_code: stApp.application_code,
        full_legal_name: stApp.full_legal_name,
        product_type: stApp.product_type,
        status: stApp.status,
        feedback: stApp.review_feedback || stApp.review_reason || 'Pending Admin review.',
        generated_account_number: stApp.generated_account_number || '',
        updated_at: stApp.updated_at || stApp.created_at
      });
    }

    if (pathOnly === '/api/member/login' && method === 'POST') {
      var rawIdent = String(body.email || body.phone || body.identifier || '').trim();
      var rawPass = String(body.password || '');
      var norm = normalizePhone(rawIdent);
      var mem = db.members.find(function (m) {
        var matchesId = rawIdent.indexOf('@') !== -1
          ? String(m.email || '').trim().toLowerCase() === rawIdent.toLowerCase()
          : (normalizePhone(m.phone) === norm || m.phone === rawIdent);
        return matchesId && verifyLocalPassword(rawPass, m.passHash || '');
      });
      if (!mem) {
        var pendApp = (db.accountApplications || []).find(function (a) {
          var matchesA = rawIdent.indexOf('@') !== -1
            ? String(a.email || '').trim().toLowerCase() === rawIdent.toLowerCase()
            : (normalizePhone(a.primary_phone) === norm || a.primary_phone === rawIdent);
          return matchesA && a.status !== 'ACTIVE';
        });
        if (pendApp) {
          return jsonResp(403, {
            error: 'Your signup application (' + pendApp.application_code + ') status is ' + pendApp.status + '. ' + (pendApp.review_feedback || 'Please wait for Admin approval.'),
            pendingApproval: true,
            status: pendApp.status,
            application_code: pendApp.application_code,
            feedback: pendApp.review_feedback || ''
          });
        }
        return jsonResp(401, { error: 'Invalid phone/email or password.' });
      }
      var mTok = makeToken('mem');
      db.sessions[mTok] = { token: mTok, role: 'member', user_id: mem.id, identifier: mem.phone };
      saveDb(db);
      return jsonResp(200, { token: mTok, member: sanitizeMember(mem) });
    }

    if (pathOnly === '/api/logout' && method === 'POST') {
      var sessOut = getSession(db, headers);
      if (sessOut) {
        delete db.sessions[sessOut.token];
        saveDb(db);
      }
      return jsonResp(200, { success: true });
    }

    if (pathOnly === '/api/auth/request-password-reset' && method === 'POST') {
      var rqType = String(body.accountType || 'member').toLowerCase() === 'admin' ? 'admin' : 'member';
      var rqIdent = String(body.identifier || body.email || body.phone || '').trim();
      if (!rqIdent) return jsonResp(400, { error: 'Please enter your registered email or phone number.' });
      db.passwordResetTokens = db.passwordResetTokens || [];
      var matchedAcct = null;
      if (rqType === 'admin') {
        matchedAcct = (db.admins || []).find(function (a) { return String(a.email || '').toLowerCase() === rqIdent.toLowerCase(); });
      } else {
        var rqNorm = normalizePhone(rqIdent);
        matchedAcct = (db.members || []).find(function (m) {
          return rqIdent.indexOf('@') !== -1
            ? String(m.email || '').toLowerCase() === rqIdent.toLowerCase()
            : (normalizePhone(m.phone) === rqNorm || m.phone === rqIdent);
        });
      }
      if (matchedAcct && (rqType !== 'admin' || Number(matchedAcct.is_active === 0 ? 0 : 1) !== 0)) {
        var otpCode = String(Math.floor(100000 + Math.random() * 900000));
        var expIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        db.passwordResetTokens.unshift({
          id: nextId(db),
          account_type: rqType,
          user_id: matchedAcct.id,
          identifier: rqType === 'admin' ? matchedAcct.email : (matchedAcct.phone || matchedAcct.email),
          code_hash: sha256Hex('shimogy-reset:' + rqType + ':' + matchedAcct.id + ':' + otpCode),
          delivery_channel: rqIdent.indexOf('@') !== -1 ? 'EMAIL' : 'DESK',
          issued_by: 'self_service',
          attempts: 0,
          expires_at: expIso,
          used_at: '',
          created_at: nowISO()
        });
        saveDb(db);
      }
      return jsonResp(200, {
        success: true,
        accountType: rqType,
        message: 'If your account details match our records, a 6-digit recovery code has been prepared (15-minute expiry). If you do not receive an email/SMS, request your desk recovery code from the SHIMOGY Admin Desk.'
      });
    }

    if (pathOnly === '/api/auth/confirm-password-reset' && method === 'POST') {
      var cfType = String(body.accountType || 'member').toLowerCase() === 'admin' ? 'admin' : 'member';
      var cfIdent = String(body.identifier || body.email || body.phone || '').trim();
      var cfCode = String(body.code || '').replace(/\s+/g, '');
      var cfPass = String(body.newPassword || '');
      if (!cfIdent || !cfCode || !cfPass) {
        return jsonResp(400, { error: 'Account identifier, 6-digit recovery code, and new password are required.' });
      }
      if (cfPass.length < (cfType === 'admin' ? 8 : 4)) {
        return jsonResp(400, { error: cfType === 'admin' ? 'Staff/Admin password must be at least 8 characters.' : 'Client password must be at least 4 characters.' });
      }
      var targetAcct = cfType === 'admin'
        ? (db.admins || []).find(function (a) { return String(a.email || '').toLowerCase() === cfIdent.toLowerCase(); })
        : (db.members || []).find(function (m) {
            return cfIdent.indexOf('@') !== -1
              ? String(m.email || '').toLowerCase() === cfIdent.toLowerCase()
              : (normalizePhone(m.phone) === normalizePhone(cfIdent) || m.phone === cfIdent);
          });
      if (!targetAcct) {
        return jsonResp(400, { error: 'Invalid or expired recovery code.' });
      }
      var tokenRow = (db.passwordResetTokens || []).find(function (t) {
        return t.account_type === cfType && Number(t.user_id) === Number(targetAcct.id) && !t.used_at;
      });
      if (!tokenRow) return jsonResp(400, { error: 'Invalid or expired recovery code. Request a new code.' });
      if (Number(tokenRow.attempts || 0) >= 5) return jsonResp(429, { error: 'Too many failed verification attempts. Request a new recovery code.' });
      if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
        return jsonResp(400, { error: 'This recovery code has expired. Please request a new code.' });
      }
      var expectedHash = sha256Hex('shimogy-reset:' + cfType + ':' + targetAcct.id + ':' + cfCode);
      if (!constantTimeEquals(expectedHash, tokenRow.code_hash)) {
        tokenRow.attempts = Number(tokenRow.attempts || 0) + 1;
        saveDb(db);
        return jsonResp(400, { error: 'Incorrect recovery code.' });
      }
      tokenRow.used_at = nowISO();
      targetAcct.passHash = hashLocalPassword(cfPass);
      delete targetAcct.pass;
      if (cfType === 'member') {
        targetAcct.password_updated_at = nowISO();
        targetAcct.password_changed_by = 'Self Recovery Code';
        revokeOtherSessions(db, 'member', targetAcct.id, '');
        db.passwordChanges.unshift({
          id: nextId(db),
          member_id: targetAcct.id,
          member_name: targetAcct.name,
          member_phone: targetAcct.phone,
          member_email: targetAcct.email || '',
          changed_by: 'Client (Recovery Code)',
          change_source: 'self_reset_code',
          change_note: 'Client reset password using a 6-digit recovery code.',
          changed_at: nowISO()
        });
      } else {
        Object.keys(db.sessions || {}).forEach(function (tok) {
          var s = db.sessions[tok];
          if (s && Number(s.user_id) === Number(targetAcct.id) && s.role !== 'member') delete db.sessions[tok];
        });
      }
      saveDb(db);
      return jsonResp(200, { success: true, message: 'Password reset successfully. You may now sign in with your new password.' });
    }

    function attachCoMembers(dbObj, mRow, rawCycles) {
      var selfId = mRow.id;
      var selfPhone = normalizePhone(mRow.phone || '');
      return (rawCycles || []).map(function (cy) {
        var cKey = String(cy.cycle_name || '').trim().toLowerCase();
        var peerNames = {};
        (dbObj.memberCycles || []).forEach(function (p) {
          var pKey = String(p.cycle_name || '').trim().toLowerCase();
          var pSt = String(p.status || 'active').toLowerCase();
          if (!cKey || pKey !== cKey || pSt === 'exited' || pSt === 'stopped') return;
          var pPhone = normalizePhone(p.member_phone || '');
          var isSelf = (p.member_id && Number(p.member_id) === Number(selfId)) || (pPhone && pPhone === selfPhone);
          if (isSelf) return;
          var owner = p.member_id ? (dbObj.members || []).find(function (mm) { return mm.id === p.member_id; }) : null;
          var disp = String((owner && owner.name) || p.member_name || '').trim();
          if (!disp) return;
          var dedupKey = p.member_id ? ('id:' + p.member_id) : ('ph:' + pPhone);
          peerNames[dedupKey] = disp;
        });
        return Object.assign({}, cy, {
          co_members: Object.keys(peerNames).map(function (k) { return peerNames[k]; }).sort()
        });
      });
    }

    function notifyCyclePeersStandalone(dbObj, cycRow, fallbackExiter) {
      var cKey = String(cycRow.cycle_name || '').trim().toLowerCase();
      if (!cKey) return;
      var exId = cycRow.member_id || null;
      var exPhone = normalizePhone(cycRow.member_phone || '');
      var exOwner = exId ? (dbObj.members || []).find(function (mm) { return mm.id === exId; }) : null;
      var exName = String((exOwner && exOwner.name) || fallbackExiter || cycRow.member_name || 'A client').trim();
      var seen = {};
      (dbObj.memberCycles || []).forEach(function (p) {
        var pKey = String(p.cycle_name || '').trim().toLowerCase();
        var pSt = String(p.status || 'active').toLowerCase();
        if (pKey !== cKey || pSt === 'exited' || pSt === 'stopped') return;
        var pPhone = normalizePhone(p.member_phone || '');
        var isSelf = (p.member_id && exId && Number(p.member_id) === Number(exId)) || (pPhone && pPhone === exPhone);
        if (isSelf) return;
        var dedupKey = p.member_id ? ('id:' + p.member_id) : ('ph:' + pPhone);
        if (seen[dedupKey]) return;
        seen[dedupKey] = true;
        dbObj.clientNotifications.unshift({
          id: nextId(dbObj),
          member_id: p.member_id || null,
          member_phone: pPhone || p.member_phone || '',
          notif_type: 'cycle_exit',
          cycle_name: cycRow.cycle_name,
          title: 'Client Left Your Cycle',
          message: exName + ' has left your cycle (' + cycRow.cycle_name + ').',
          is_read: 0,
          created_at: nowISO()
        });
      });
    }

    if (pathOnly === '/api/member/me' && method === 'GET') {
      var mSess = getSession(db, headers);
      if (!mSess || mSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var mRow = db.members.find(function (m) { return m.id === mSess.user_id; });
      if (!mRow) return jsonResp(404, { error: 'Client account not found.' });
      var ownCycles = db.memberCycles.filter(function (c) { return belongsToMemberRow(c, mRow); });
      var ownNotifs = (db.clientNotifications || []).filter(function (n) { return belongsToMemberRow(n, mRow); });
      var ownConsent = (db.commConsent || []).find(function (c) { return c.member_id === mRow.id || normalizePhone(c.phone) === normalizePhone(mRow.phone); });
      var ownTxReqs = (db.transactionRequests || []).filter(function (t) { return belongsToMemberRow(t, mRow); });
      var ownSvcReqs = (db.requests || []).filter(function (r) {
        return normalizePhone(r.applicant_phone || '') === normalizePhone(mRow.phone || '');
      });
      return jsonResp(200, {
        member: Object.assign(sanitizeMember(mRow), {
          investments: db.investments.filter(function (i) { return belongsToMemberRow(i, mRow); }),
          savings: db.savings.filter(function (s) { return belongsToMemberRow(s, mRow); }),
          loans: db.loans.filter(function (l) { return belongsToMemberRow(l, mRow); }),
          cycles: attachCoMembers(db, mRow, ownCycles),
          notifications: ownNotifs,
          accounts: (db.accounts || []).filter(function (a) { return Number(a.member_id) === Number(mRow.id); }),
          receipts: (db.receipts || []).filter(function (r) { return Number(r.member_id) === Number(mRow.id); }),
          transaction_requests: ownTxReqs,
          service_requests: ownSvcReqs,
          comm_consent: ownConsent || { phone: mRow.phone, sms_opt_in: 1, whatsapp_opt_in: 0, promotional_opt_in: 1, preferred_channel: 'SMS', opted_out: 0 }
        })
      });
    }

    if (pathOnly === '/api/member/withdraw' && method === 'POST') {
      var wSess = getSession(db, headers);
      if (!wSess || wSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var wMem = db.members.find(function (m) { return m.id === wSess.user_id; });
      if (!wMem) return jsonResp(404, { error: 'Client account not found.' });
      var wAmt = Math.round(Number(body.amount || 0));
      if (!Number.isFinite(wAmt) || wAmt <= 0) return jsonResp(400, { error: 'Withdrawal amount must be a positive UGX integer.' });
      var memSavs = (db.savings || []).filter(function (s) { return belongsToMemberRow(s, wMem); });
      var targetSavId = Number(body.savings_id || 0);
      if (targetSavId) {
        var targetSav = memSavs.find(function (s) { return Number(s.id) === targetSavId; });
        if (!targetSav) return jsonResp(404, { error: 'Selected savings record was not found.' });
        var tSt = String(targetSav.account_type || '').toLowerCase().indexOf('fixed') !== -1 || String(targetSav.status || '').toLowerCase() === 'locked' ? 'Locked' : 'Available';
        if (tSt === 'Locked') return jsonResp(409, { error: 'Withdrawal blocked: Fixed Deposit accounts are Locked until maturity.' });
        if (wAmt > Math.round(Number(targetSav.balance || 0))) {
          return jsonResp(400, { error: 'Requested withdrawal exceeds available account balance.' });
        }
      } else {
        var availSum = 0;
        var lockedSum = 0;
        memSavs.forEach(function (s) {
          var isFixed = String(s.account_type || '').toLowerCase().indexOf('fixed') !== -1 || String(s.status || '').toLowerCase() === 'locked';
          if (isFixed) lockedSum += Math.round(Number(s.balance || 0));
          else availSum += Math.round(Number(s.balance || 0));
        });
        if (memSavs.length > 0 && availSum <= 0 && lockedSum > 0) {
          return jsonResp(409, { error: 'Withdrawal blocked: Your funds are held in a Locked Fixed Account and cannot be withdrawn before maturity.' });
        }
        var maxW = memSavs.length > 0 ? availSum : Math.round(Number(wMem.balance || 0));
        if (wAmt > maxW) return jsonResp(400, { error: 'Requested withdrawal exceeds withdrawable Available balance.' });
      }
      var wChanRaw = String(body.channel || 'MOMO').trim().toUpperCase();
      var wChan = wChanRaw === 'CASH' ? 'CASH' : (wChanRaw === 'BANK' ? 'BANK' : 'MOMO');
      var wDest = String(body.destination || wMem.name || '').trim().slice(0, 160);
      var wPurpose = String(body.purpose || 'Client Portal withdrawal request').trim().slice(0, 400);
      var wId = nextId(db);
      var wCode = 'SG-WDR-' + String(Date.now()).slice(-5) + String(wId);
      var wReqObj = {
        id: wId,
        request_code: wCode,
        member_id: wMem.id,
        member_name: wMem.name,
        member_phone: wMem.phone,
        account_id: body.account_id || null,
        account_number: '',
        service_code: 'secure_savings',
        transaction_type: 'withdrawal',
        amount: wAmt,
        purpose: wPurpose,
        proposed_beneficiary: wDest,
        proposed_channel: wChan,
        status: 'PENDING',
        created_by_id: 0,
        created_by_name: wMem.name + ' (Portal)',
        created_by_role: 'client',
        created_at: nowISO(),
        updated_at: nowISO()
      };
      db.transactionRequests.unshift(wReqObj);
      db.clientNotifications.unshift({
        id: nextId(db),
        member_id: wMem.id,
        member_phone: wMem.phone,
        notif_type: 'withdrawal_request',
        cycle_name: wCode,
        title: 'Withdrawal Request Submitted',
        message: 'Your withdrawal request (' + wCode + ') for UGX ' + wAmt.toLocaleString('en-US') + ' via ' + wChan + ' is pending Manager review & Finance execution.',
        is_read: 0,
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, { request: wReqObj, ledger_impact: 'NONE', message: 'Withdrawal request submitted. Your balance remains unchanged until Finance Execution is confirmed.' });
    }

    if (pathOnly === '/api/member/deposit' && method === 'POST') {
      var dSess = getSession(db, headers);
      if (!dSess || dSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var dMem = db.members.find(function (m) { return m.id === dSess.user_id; });
      if (!dMem) return jsonResp(404, { error: 'Client account not found.' });
      var dAmt = Math.round(Number(body.amount || 0));
      if (!Number.isFinite(dAmt) || dAmt < 1000) return jsonResp(400, { error: 'Deposit amount must be at least UGX 1,000.' });
      var dChanRaw = String(body.channel || 'MOMO').trim().toUpperCase();
      var dChan = dChanRaw === 'CASH' ? 'CASH' : (dChanRaw === 'BANK' ? 'BANK' : 'MOMO');
      var dPaySrc = dChan === 'MOMO'
        ? String(body.payment_phone || body.momo_phone || body.payment_source || '').trim().slice(0, 48)
        : (dChan === 'BANK' ? String(body.bank_account_no || body.bank_account || body.payment_source || '').trim().slice(0, 64) : '');
      var dBankNm = String(body.bank_name || '').trim().slice(0, 64);
      var dRawRef = String(body.deposit_reference || body.reference || '').trim().slice(0, 80);
      var dRef = (dChan === 'MOMO' && dPaySrc)
        ? ('MoMo: ' + dPaySrc + (dRawRef ? ' | Ref: ' + dRawRef : '')).slice(0, 120)
        : (dChan === 'BANK' && dPaySrc)
          ? ('Bank Acc: ' + (dBankNm ? dBankNm + ' ' : '') + dPaySrc + (dRawRef ? ' | Ref: ' + dRawRef : '')).slice(0, 120)
          : dRawRef.slice(0, 120);
      var dNotesBase = String(body.notes || body.purpose || 'Client Portal deposit request').trim().slice(0, 300);
      var dNotes = dPaySrc
        ? (dNotesBase + ' (' + (dChan === 'BANK' ? 'Bank Acc No: ' + (dBankNm ? dBankNm + ' - ' : '') : 'MoMo No: ') + dPaySrc + ')').slice(0, 400)
        : dNotesBase;
      var matchedAcc = (db.accounts || []).find(function (a) {
        return Number(a.member_id) === Number(dMem.id) &&
          ((body.account_id && Number(a.id) === Number(body.account_id)) ||
           (body.account_number && String(a.account_number) === String(body.account_number)));
      }) || (db.accounts || []).find(function (a) { return Number(a.member_id) === Number(dMem.id); });
      var dId = nextId(db);
      var dCode = 'SG-DEP-' + String(Date.now()).slice(-5) + String(dId);
      var dReqObj = {
        id: dId,
        request_code: dCode,
        member_id: dMem.id,
        member_name: dMem.name,
        member_phone: dMem.phone,
        account_id: (matchedAcc && matchedAcc.id) || body.account_id || null,
        account_number: (matchedAcc && matchedAcc.account_number) || String(body.account_number || ''),
        service_code: 'secure_savings',
        transaction_type: 'deposit',
        amount: dAmt,
        purpose: dNotes,
        proposed_beneficiary: dMem.name,
        proposed_channel: dChan,
        intake_reference: dRef,
        status: 'PENDING',
        created_by_id: 0,
        created_by_name: dMem.name + ' (Portal)',
        created_by_role: 'client',
        created_at: nowISO(),
        updated_at: nowISO()
      };
      db.transactionRequests.unshift(dReqObj);
      db.clientNotifications.unshift({
        id: nextId(db),
        member_id: dMem.id,
        member_phone: dMem.phone,
        notif_type: 'deposit_request',
        cycle_name: dCode,
        title: 'Deposit Request Submitted',
        message: 'Your deposit request (' + dCode + ') for UGX ' + dAmt.toLocaleString('en-US') + ' via ' + dChan + (dPaySrc ? ' (' + dPaySrc + ')' : '') + ' is awaiting verification & Finance posting.',
        is_read: 0,
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, { request: dReqObj, ledger_impact: 'NONE', message: 'Deposit request submitted. Balance updates once Admin & Finance confirm receipt.' });
    }

    if (pathOnly === '/api/member/accounts' && method === 'POST') {
      var naSess = getSession(db, headers);
      if (!naSess || naSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var naMem = db.members.find(function (m) { return m.id === naSess.user_id; });
      if (!naMem) return jsonResp(404, { error: 'Client account not found.' });
      var naProd = String(body.product_type || 'Secure Savings').trim().slice(0, 80);
      var naCode = 'APP-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4) + randomHex(1).toUpperCase();
      var naApp = {
        id: nextId(db),
        application_code: naCode,
        member_id: naMem.id,
        duplicate_match_id: naMem.id,
        full_legal_name: naMem.name,
        primary_phone: naMem.phone,
        email: naMem.email || '',
        address_location: naMem.group_name || 'Kampala',
        national_id: naMem.national_id || '',
        occupation: String(body.notes || '').trim().slice(0, 80),
        product_type: naProd,
        service_team: naProd.toLowerCase().indexOf('loan') !== -1 ? 'smart_loans' : (naProd.toLowerCase().indexOf('cycle') !== -1 ? 'smart_cycles' : (naProd.toLowerCase().indexOf('invest') !== -1 ? 'investments' : 'savings')),
        kyc_id_captured: 1,
        kyc_details_checked: 1,
        terms_accepted: 1,
        comm_pref_recorded: 1,
        sms_opt_in: 1,
        preferred_channel: 'SMS',
        status: 'PENDING_MANAGER',
        signup_source: 'client_portal',
        created_by_id: 0,
        created_by_name: naMem.name + ' (Portal)',
        opening_balance: 0,
        created_at: nowISO(),
        updated_at: nowISO()
      };
      db.accountApplications.unshift(naApp);
      saveDb(db);
      return jsonResp(201, {
        success: true,
        application: naApp,
        application_code: naCode,
        status: 'PENDING_MANAGER',
        message: 'Your ' + naProd + ' account request (' + naCode + ') has been submitted for Manager review and SIG account number activation.'
      });
    }

    if (pathOnly === '/api/member/service-requests' && method === 'POST') {
      var msSess = getSession(db, headers);
      if (!msSess || msSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var msMem = db.members.find(function (m) { return m.id === msSess.user_id; });
      if (!msMem) return jsonResp(404, { error: 'Client account not found.' });
      var msId = nextId(db);
      var msType = String(body.request_type || 'investment').trim().slice(0, 60);
      var msRow = {
        id: msId,
        request_type: msType,
        applicant_name: msMem.name,
        applicant_phone: msMem.phone,
        details_json: JSON.stringify({
          source: 'client_portal',
          member_id: msMem.id,
          title: String(body.title || msType),
          amount: Number(body.amount || 0),
          notes: String(body.notes || '')
        }),
        age_confirmed: 1,
        guardian_name: '',
        status: 'pending',
        created_at: nowISO()
      };
      db.requests.unshift(msRow);
      saveDb(db);
      return jsonResp(201, { request: msRow, message: 'Service request received by Operations Desk.' });
    }

    if (pathOnly === '/api/member/preferences' && method === 'POST') {
      var prefSess = getSession(db, headers);
      if (!prefSess || prefSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var prefMem = db.members.find(function (m) { return m.id === prefSess.user_id; });
      if (!prefMem) return jsonResp(404, { error: 'Client account not found.' });
      var ph = normalizePhone(prefMem.phone);
      var existingC = (db.commConsent || []).find(function (c) { return normalizePhone(c.phone) === ph; });
      if (existingC) {
        existingC.sms_opt_in = body.sms_opt_in === false ? 0 : 1;
        existingC.whatsapp_opt_in = body.whatsapp_opt_in ? 1 : 0;
        existingC.promotional_opt_in = body.promotional_opt_in === false ? 0 : 1;
        existingC.preferred_channel = String(body.preferred_channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS';
        existingC.opted_out = body.opted_out ? 1 : 0;
        existingC.updated_at = nowISO();
      } else {
        existingC = {
          id: nextId(db),
          phone: ph,
          member_id: prefMem.id,
          member_name: prefMem.name,
          sms_opt_in: body.sms_opt_in === false ? 0 : 1,
          whatsapp_opt_in: body.whatsapp_opt_in ? 1 : 0,
          promotional_opt_in: body.promotional_opt_in === false ? 0 : 1,
          preferred_channel: String(body.preferred_channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
          opted_out: body.opted_out ? 1 : 0,
          updated_at: nowISO()
        };
        db.commConsent.unshift(existingC);
      }
      saveDb(db);
      return jsonResp(200, { success: true, consent: existingC });
    }

    var mCycleAct = pathOnly.match(/^\/api\/member\/cycles\/(\d+)\/action$/);
    if (mCycleAct && method === 'POST') {
      var cSess = getSession(db, headers);
      if (!cSess || cSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var cMem = db.members.find(function (m) { return m.id === cSess.user_id; });
      var targetCycId = Number(mCycleAct[1]);
      var cycRow = db.memberCycles.find(function (c) { return c.id === targetCycId; });
      if (!cycRow || !cMem) return jsonResp(404, { error: 'Cycle record not found.' });
      var normMemPhone = normalizePhone(cMem.phone);
      if (cycRow.member_id !== cMem.id && normalizePhone(cycRow.member_phone) !== normMemPhone) {
        return jsonResp(403, { error: 'You are not authorized to modify this cycle.' });
      }
      var actName = String(body.action || '').toLowerCase();
      if (actName !== 'exit' && actName !== 'stop') {
        return jsonResp(400, { error: 'Valid action (exit or stop) is required.' });
      }
      var curCycSt = String(cycRow.status || 'active').toLowerCase();
      if (curCycSt === 'exited' || curCycSt === 'stopped' || curCycSt === 'completed') {
        return jsonResp(400, { error: 'This cycle has already been closed.' });
      }
      if (curCycSt === 'exit_pending') {
        return jsonResp(409, { error: 'Your cycle exit request is already awaiting admin approval.' });
      }
      var cKeyCheck = String(cycRow.cycle_name || '').trim().toLowerCase();
      var hasPeers = db.memberCycles.some(function (p) {
        var pSt = String(p.status || 'active').toLowerCase();
        var pPh = normalizePhone(p.member_phone || '');
        var isSelf = p.member_id === cMem.id || pPh === normMemPhone;
        return !isSelf && String(p.cycle_name || '').trim().toLowerCase() === cKeyCheck && pSt !== 'exited' && pSt !== 'stopped';
      });
      if (actName !== 'exit' && !hasPeers) {
        cycRow.status = 'stopped';
        saveDb(db);
        return jsonResp(200, { success: true, status: 'stopped', pendingApproval: false, message: 'Custom cycle stopped successfully.' });
      }
      cycRow.status = 'exit_pending';
      if (!db.cycleExitRequests.some(function (r) { return r.member_cycle_id === targetCycId && r.status === 'pending'; })) {
        db.cycleExitRequests.unshift({
          id: nextId(db),
          member_cycle_id: targetCycId,
          member_id: cMem.id,
          member_phone: cMem.phone,
          member_name: cMem.name || cycRow.member_name || 'Client',
          cycle_name: cycRow.cycle_name,
          cycle_type: cycRow.cycle_type || 'public',
          action_type: actName,
          reason: String(body.reason || ''),
          status: 'pending',
          created_at: nowISO(),
          processed_at: ''
        });
      }
      saveDb(db);
      return jsonResp(200, { success: true, status: 'exit_pending', pendingApproval: true, message: 'Cycle exit request submitted. It will take effect once accepted by Admin.' });
    }

    if (pathOnly === '/api/member/notifications/read-all' && method === 'POST') {
      var nrSess = getSession(db, headers);
      if (!nrSess || nrSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var nrMem = db.members.find(function (m) { return m.id === nrSess.user_id; });
      if (!nrMem) return jsonResp(404, { error: 'Client not found.' });
      (db.clientNotifications || []).forEach(function (n) {
        if (n.member_id === nrMem.id || n.member_phone === nrMem.phone) n.is_read = 1;
      });
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    if (pathOnly === '/api/member/support-chat' && method === 'GET') {
      var scSess = getSession(db, headers);
      if (!scSess || scSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      db.clientSupportMessages = db.clientSupportMessages || [];
      var scMsgs = db.clientSupportMessages.filter(function (m) { return Number(m.member_id) === Number(scSess.user_id); });
      var scUnread = scMsgs.filter(function (m) { return m.sender_type === 'admin' && Number(m.is_read_by_member || 0) === 0; }).length;
      return jsonResp(200, { messages: scMsgs, unreadCount: scUnread });
    }

    if (pathOnly === '/api/member/support-chat' && method === 'POST') {
      var scpSess = getSession(db, headers);
      if (!scpSess || scpSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var scpMem = db.members.find(function (m) { return m.id === scpSess.user_id; });
      if (!scpMem) return jsonResp(404, { error: 'Client not found.' });
      var scpMsg = String(body.message || '').trim().slice(0, 2000);
      if (!scpMsg) return jsonResp(400, { error: 'Message cannot be empty.' });
      db.clientSupportMessages = db.clientSupportMessages || [];
      var scpRow = {
        id: nextId(db),
        message_code: 'CSM-' + Date.now().toString(36).toUpperCase(),
        member_id: scpMem.id,
        member_name: scpMem.name,
        member_phone: scpMem.phone,
        sender_type: 'member',
        sender_id: scpMem.id,
        sender_name: scpMem.name,
        message: scpMsg,
        attachment_url: '',
        is_read_by_admin: 0,
        is_read_by_member: 1,
        client_msg_id: String(body.client_msg_id || ''),
        created_at: nowISO()
      };
      db.clientSupportMessages.push(scpRow);
      saveDb(db);
      return jsonResp(201, { message: scpRow });
    }

    if (pathOnly === '/api/member/support-chat/read' && method === 'POST') {
      var scrSess = getSession(db, headers);
      if (!scrSess || scrSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      (db.clientSupportMessages || []).forEach(function (m) {
        if (Number(m.member_id) === Number(scrSess.user_id) && m.sender_type === 'admin') m.is_read_by_member = 1;
      });
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    var mMemChatLoc = pathOnly.match(/^\/api\/member\/support-chat\/(\d+)$/);
    if (mMemChatLoc && (method === 'PUT' || method === 'DELETE')) {
      var scEdSess = getSession(db, headers);
      if (!scEdSess || scEdSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var scEdId = Number(mMemChatLoc[1]);
      var scRow = (db.clientSupportMessages || []).find(function (m) { return Number(m.id) === scEdId; });
      if (!scRow) return jsonResp(404, { error: 'Message not found.' });
      if (Number(scRow.member_id) !== Number(scEdSess.user_id) || String(scRow.sender_type || '').toLowerCase() !== 'member') {
        return jsonResp(403, { error: 'You can only modify your own sent messages.' });
      }
      if (method === 'PUT') {
        if (Number(scRow.is_deleted || 0) === 1) return jsonResp(400, { error: 'Deleted messages cannot be edited.' });
        var scNxtTxt = String(body.message || '').trim().slice(0, 2000);
        if (!scNxtTxt) return jsonResp(400, { error: 'Message cannot be empty.' });
        scRow.message = scNxtTxt;
        scRow.is_edited = 1;
        scRow.edited_at = nowISO();
        saveDb(db);
        return jsonResp(200, { message: scRow });
      }
      scRow.message = 'This message was deleted';
      scRow.attachment_url = '';
      scRow.is_deleted = 1;
      scRow.deleted_at = nowISO();
      scRow.deleted_by_name = scRow.member_name || 'Client';
      saveDb(db);
      return jsonResp(200, { success: true, message: scRow });
    }

    var mNotifRead = pathOnly.match(/^\/api\/member\/notifications\/(\d+)\/read$/);
    if (mNotifRead && method === 'POST') {
      var nSess = getSession(db, headers);
      if (!nSess || nSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var nMem = db.members.find(function (m) { return m.id === nSess.user_id; });
      var nId = Number(mNotifRead[1]);
      var nItem = (db.clientNotifications || []).find(function (n) { return n.id === nId; });
      if (!nItem || !nMem) return jsonResp(404, { error: 'Notification not found.' });
      if (nItem.member_id !== nMem.id && normalizePhone(nItem.member_phone) !== normalizePhone(nMem.phone)) {
        return jsonResp(403, { error: 'Not authorized.' });
      }
      nItem.is_read = 1;
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    if (pathOnly === '/api/member/change-password' && method === 'POST') {
      var cpSess = getSession(db, headers);
      if (!cpSess || cpSess.role !== 'member') return jsonResp(401, { error: 'Authentication required.' });
      var cpMem = db.members.find(function (m) { return m.id === cpSess.user_id; });
      if (!cpMem || !verifyLocalPassword(String(body.currentPassword || ''), cpMem.passHash || '')) {
        return jsonResp(400, { error: 'Current password is incorrect.' });
      }
      if (!body.newPassword || String(body.newPassword).length < 4) {
        return jsonResp(400, { error: 'New password must be at least 4 characters.' });
      }
      var cpTs = nowISO();
      cpMem.passHash = hashLocalPassword(String(body.newPassword));
      delete cpMem.pass;
      cpMem.password_updated_at = cpTs;
      cpMem.password_changed_by = 'Client';
      revokeOtherSessions(db, 'member', cpMem.id, cpSess.token);
      db.passwordChanges.unshift({
        id: nextId(db),
        member_id: cpMem.id,
        member_name: cpMem.name,
        member_phone: cpMem.phone,
        member_email: cpMem.email || '',
        changed_by: 'Client',
        change_source: 'client_portal',
        change_note: 'Client updated their password via Client Dashboard.',
        changed_at: cpTs
      });
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    if (pathOnly === '/api/admin/setup-status' && method === 'GET') {
      var needsSetup = (db.admins || []).every(function (a) { return !a.passHash; });
      return jsonResp(200, { needsSetup: needsSetup });
    }

    if (pathOnly === '/api/admin/setup-claim' && method === 'POST') {
      var unclaimed = (db.admins || []).every(function (a) { return !a.passHash; });
      if (!unclaimed) {
        return jsonResp(403, { error: 'Initial admin account has already been configured. Sign in with your password.' });
      }
      var claimEmail = String(body.email || '').trim().toLowerCase();
      var claimPass = String(body.password || '');
      if (!claimEmail || claimEmail.indexOf('@') === -1) {
        return jsonResp(400, { error: 'A valid administrator email address is required.' });
      }
      if (claimPass.length < 8) {
        return jsonResp(400, { error: 'Initial administrator password must be at least 8 characters.' });
      }
      var targetAdm = db.admins.find(function (a) { return a.email.toLowerCase() === claimEmail; });
      if (targetAdm) {
        targetAdm.passHash = hashLocalPassword(claimPass);
        delete targetAdm.pass;
      } else {
        targetAdm = {
          id: nextId(db),
          email: claimEmail,
          name: 'SHIMOGY Administrator',
          passHash: hashLocalPassword(claimPass)
        };
        db.admins.push(targetAdm);
      }
      var claimTok = makeToken('adm');
      db.sessions[claimTok] = { token: claimTok, role: 'admin', user_id: targetAdm.id, identifier: targetAdm.email };
      saveDb(db);
      return jsonResp(200, { token: claimTok, admin: { id: targetAdm.id, email: targetAdm.email, name: targetAdm.name } });
    }

    if (pathOnly === '/api/admin/login' && method === 'POST') {
      var emailIn = String(body.email || '').trim().toLowerCase();
      var adm = db.admins.find(function (a) { return a.email.toLowerCase() === emailIn; });
      if (!adm || !verifyLocalPassword(String(body.password || ''), adm.passHash || '')) {
        return jsonResp(401, { error: 'Invalid staff email or password.' });
      }
      if (Number(adm.is_active === undefined ? 1 : adm.is_active) === 0) {
        return jsonResp(403, { error: 'This staff account has been suspended.' });
      }
      var sRole = adm.role || 'admin';
      var aTok = makeToken('adm');
      db.sessions[aTok] = { token: aTok, role: sRole, user_id: adm.id, identifier: adm.email, staff_name: adm.name };
      saveDb(db);
      return jsonResp(200, {
        token: aTok,
        department: normalizeDeptKey(sRole),
        admin: { id: adm.id, email: adm.email, name: adm.name, role: sRole, approval_limit: adm.approval_limit || 0, staff_code: adm.staff_code || '' }
      });
    }

    // Staff / Admin protected endpoints
    var aSess = getSession(db, headers);
    var staffRoleSet = { operations: 1, manager: 1, finance: 1, tech_market: 1, md_board: 1, admin: 1 };
    if (!aSess || !staffRoleSet[String(aSess.role || '').toLowerCase()]) {
      return jsonResp(401, { error: 'Staff authentication required.' });
    }

    if (pathOnly.indexOf('/api/staff/') === 0) {
      var curStaff = db.admins.find(function (a) { return a.id === aSess.user_id; }) || {
        id: aSess.user_id, email: aSess.identifier, name: aSess.staff_name || 'Staff', role: aSess.role || 'admin', approval_limit: 0
      };
      var sRoleNow = String(curStaff.role || aSess.role || 'admin').toLowerCase();
      if (pathOnly === '/api/staff/dashboard' && method === 'GET') {
        var stDept = normalizeDeptKey(sRoleNow);
        var isStMd = stDept === 'md_board';
        var isStTech = stDept === 'tech_market';
        var isStFin = stDept === 'finance';
        var isStOps = stDept === 'operations';
        var isStMgr = stDept === 'manager';
        var rcpByReq = {};
        (db.receipts || []).forEach(function (rc) { if (rc.request_id) rcpByReq[rc.request_id] = rc.receipt_number; });
        var enrichedTxReqs = isStTech ? [] : (db.transactionRequests || []).map(function (t) {
          return Object.assign({}, t, { receipt_number: rcpByReq[t.id] || t.receipt_number || '' });
        });
        var pendingTxCnt = isStFin ? 0 : enrichedTxReqs.filter(function (t) { return t.status === 'PENDING' || t.status === 'SUBMITTED'; }).length;
        var pendingAcctCnt = isStTech || isStFin ? 0 : (db.accountApplications || []).filter(function (a) { return a.status === 'PENDING_MANAGER' || a.status === 'PENDING_MANAGER_APPROVAL'; }).length;
        var awaitingFinCnt = enrichedTxReqs.filter(function (t) { return ['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS'].indexOf(t.status) !== -1; }).length;
        var postedTxCnt = enrichedTxReqs.filter(function (t) { return t.status === 'EXECUTED_POSTED'; }).length;
        var newEnqCnt = (isStTech || isStFin) ? 0 : (db.advisoryEnquiries || []).filter(function (e) { return String(e.status || 'NEW').toUpperCase() === 'NEW'; }).length;
        var limCfg = db.opsLimits || { finance_simple_tx_limit: 1000000, manager_expense_limit: 1000000 };
        var scTasks = (isStMd || isStMgr)
          ? (db.staffTasks || [])
          : (db.staffTasks || []).filter(function (tk) { return Number(tk.assigned_to_id) === Number(curStaff.id) || normalizeDeptKey(tk.assigned_department) === stDept; });
        var scAccounts = isStMd
          ? (db.accounts || [])
          : (isStFin
              ? (db.accounts || []).map(function (a) {
                  return { id: a.id, account_number: a.account_number, member_id: a.member_id, member_name: a.member_name, product_type: a.product_type, status: a.status, balance: a.balance };
                })
              : ((isStOps || isStMgr)
                  ? (db.accounts || []).map(function (a) {
                      return { id: a.id, account_number: a.account_number, member_id: a.member_id, member_name: a.member_name, product_type: a.product_type, status: a.status };
                    })
                  : []));
        var scMembers = isStMd
          ? db.members.map(sanitizeMember)
          : ((isStOps || isStMgr)
              ? db.members.map(function (m) { return { id: m.id, name: m.name, phone: m.phone, status: m.status }; })
              : []);
        return jsonResp(200, {
          staffUser: { id: curStaff.id, email: curStaff.email, name: curStaff.name, role: sRoleNow, service_team: curStaff.service_team || '', approval_limit: curStaff.approval_limit || 0, staff_code: curStaff.staff_code || '' },
          kpis: {
            activeMembers: (isStTech || isStFin) ? 0 : db.members.filter(function (m) { return String(m.status || 'active').toLowerCase() === 'active'; }).length,
            totalSavingsLedger: isStMd ? (db.accounts || []).reduce(function (s, a) { return s + Number(a.balance || 0); }, 0) : 0,
            totalLoanPortfolio: 0,
            totalInvestmentsLedger: 0,
            totalCyclesLedger: 0,
            pendingTxApprovals: pendingTxCnt,
            pendingAcctApprovals: pendingAcctCnt,
            pendingApprovals: pendingTxCnt + pendingAcctCnt,
            awaitingFinance: awaitingFinCnt,
            exceptionsCount: enrichedTxReqs.filter(function (t) { return t.status === 'FAILED' || t.status === 'RETURNED_FOR_CORRECTION'; }).length,
            executedToday: (isStMd || isStFin) ? (db.financeExecutions || []).filter(function (f) { return f.status === 'EXECUTED_POSTED' && String(f.execution_timestamp || '').indexOf(todayISO()) === 0; }).length : 0,
            auditEventsCount: (isStMd || isStMgr) ? (db.auditEvents || []).length : 0,
            receiptsCount: isStTech ? 0 : (db.receipts || []).length,
            smsDeliveryRate: 100,
            tx_submitted: pendingTxCnt,
            tx_approved_pending: awaitingFinCnt,
            tx_posted: postedTxCnt,
            accounts_pending: pendingAcctCnt,
            enquiries_new: newEnqCnt,
            plansCount: (db.plans || []).length,
            cyclesCount: (db.publicCycles || []).length,
            updatesCount: (db.updates || []).length,
            slidesCount: (db.heroSlides || []).length,
            testimonialsCount: (db.testimonials || []).length
          },
          channelReconciliation: {
            CASH: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
            MOMO: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
            BANK: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
            Cash: { count: 0, total_ugx: 0 },
            'Mobile Money': { count: 0, total_ugx: 0 },
            Bank: { count: 0, total_ugx: 0 }
          },
          servicesCatalogue: db.servicesCatalogue || [],
          routingRules: db.routingRules || [],
          members: scMembers,
          accounts: scAccounts,
          accountApplications: (isStTech || isStFin) ? [] : (db.accountApplications || []),
          transactionRequests: enrichedTxReqs,
          financeExecutions: (isStMd || isStFin || isStMgr) ? (db.financeExecutions || []) : [],
          ledgerEntries: (isStMd || isStFin) ? (db.ledgerEntries || []) : [],
          receipts: (isStMd || isStFin || isStOps) ? (db.receipts || []) : [],
          reversals: (isStMd || isStFin) ? (db.reversals || []) : [],
          advisoryEnquiries: (isStTech || isStFin) ? [] : (db.advisoryEnquiries || []),
          commConsent: (isStTech || isStFin) ? [] : (db.commConsent || []),
          templates: (isStTech || isStFin) ? [] : (db.templates || []),
          campaigns: (isStTech || isStFin) ? [] : (db.campaigns || []),
          deliveries: (isStTech || isStFin) ? [] : (db.deliveries || []),
          auditEvents: (isStMd || isStMgr) ? (db.auditEvents || []) : [],
          boardRoomMessages: db.boardRoomMessages || [],
          scheduledAppointments: (isStMd || isStOps || isStMgr) ? (db.scheduledAppointments || []) : [],
          internalExpenses: (isStMd || isStFin || isStMgr) ? (db.internalExpenses || []) : [],
          staffTasks: scTasks,
          opsLimits: limCfg,
          staffUsers: db.admins.map(function (a) { return { id: a.id, email: a.email, name: a.name, role: a.role || 'admin', service_team: a.service_team || '', is_active: a.is_active === 0 ? 0 : 1, staff_code: a.staff_code || '' }; }),
          clientChatUnreadCount: (isStMd || isStOps) ? (db.clientSupportMessages || []).filter(function (m) { return m.sender_type === 'member' && !m.is_read_by_admin && Number(m.is_deleted || 0) === 0; }).length : 0,
          onlineStaffUsers: [{ id: curStaff.id, name: curStaff.name, role: sRoleNow, dept: stDept }],
          backupStatus: { databaseMode: 'standalone', lastVerifiedAt: nowISO(), smsGatewayConfigured: false, whatsappConfigured: false }
        });
      }
      if (pathOnly === '/api/staff/board-room' && method === 'GET') {
        return jsonResp(200, { messages: db.boardRoomMessages || [] });
      }
      if (pathOnly === '/api/staff/board-room' && method === 'POST') {
        var brSubj = String(body.subject || '').trim().slice(0, 160);
        var brMsg = String(body.message || '').trim().slice(0, 2000);
        if (!brSubj || !brMsg) return jsonResp(400, { error: 'Subject and message body are required.' });
        var brObj = {
          id: nextId(db),
          thread_code: 'BRD-' + Date.now().toString(36).toUpperCase(),
          parent_id: body.parent_id ? Number(body.parent_id) : null,
          sender_id: curStaff.id,
          sender_name: curStaff.name,
          sender_role: normalizeDeptKey(sRoleNow),
          target_department: String(body.target_department || 'all').toLowerCase(),
          priority: String(body.priority || 'normal').toLowerCase(),
          subject: brSubj,
          message: brMsg,
          reference_code: String(body.reference_code || ''),
          status: 'OPEN',
          resolved_by_name: '',
          resolved_at: '',
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.boardRoomMessages.unshift(brObj);
        saveDb(db);
        return jsonResp(201, { message: brObj });
      }
      var mBrdUpd = pathOnly.match(/^\/api\/staff\/board-room\/(\d+)$/);
      if (mBrdUpd && method === 'PUT') {
        var brId = Number(mBrdUpd[1]);
        var brRow = (db.boardRoomMessages || []).find(function (x) { return x.id === brId; });
        if (!brRow) return jsonResp(404, { error: 'Thread not found.' });
        brRow.status = String(body.status || 'RESOLVED').toUpperCase();
        if (brRow.status === 'RESOLVED') {
          brRow.resolved_by_name = curStaff.name;
          brRow.resolved_at = nowISO();
        }
        brRow.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { message: brRow });
      }
      var mSrRoute = pathOnly.match(/^\/api\/staff\/service-requests\/(\d+)\/route$/);
      if (mSrRoute && method === 'POST') {
        var srId = Number(mSrRoute[1]);
        var srRow = (db.requests || []).find(function (x) { return x.id === srId; });
        if (!srRow) return jsonResp(404, { error: 'Service request not found.' });
        var routeTo = String(body.route_to || 'transaction').toLowerCase();
        var srPhone = normalizePhone(srRow.applicant_phone || '');
        var matchedMem = db.members.find(function (m) { return normalizePhone(m.phone) === srPhone; });
        if (routeTo === 'account') {
          var newAccApp = {
            id: nextId(db),
            application_code: 'ACC-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4),
            member_id: matchedMem ? matchedMem.id : null,
            full_legal_name: srRow.applicant_name,
            primary_phone: srPhone,
            product_type: String(body.product_type || 'Secure Savings'),
            status: 'DRAFT',
            created_by_id: curStaff.id,
            created_by_name: curStaff.name,
            opening_balance: 0,
            created_at: nowISO(),
            updated_at: nowISO()
          };
          db.accountApplications.unshift(newAccApp);
          srRow.status = 'routed';
          saveDb(db);
          return jsonResp(201, { routedTo: 'account', record: newAccApp });
        }
        if (!matchedMem) {
          return jsonResp(409, { error: 'No active Client profile found. Route as Open Account first.' });
        }
        var parsedDetSt = {};
        try { parsedDetSt = JSON.parse(String(srRow.details_json || '{}')); } catch (e) {}
        var rawAmtSt = (body.amount !== undefined && body.amount !== null && String(body.amount).trim() !== '') ? body.amount : (parsedDetSt.amount !== undefined ? parsedDetSt.amount : parsedDetSt.requested_amount);
        var cleanAmtSt = rawAmtSt !== undefined && rawAmtSt !== null ? Number(String(rawAmtSt).replace(/[^\d.]/g, '')) : NaN;
        if (!isFinite(cleanAmtSt) || cleanAmtSt <= 0) {
          return jsonResp(400, { error: 'Cannot route request without a valid amount. Enter the exact UGX amount first.' });
        }
        var srTypeSt = String(srRow.request_type || '').toLowerCase();
        var rtTxObj = {
          id: nextId(db),
          request_code: parsedDetSt.request_code && /^SG-/i.test(String(parsedDetSt.request_code)) ? String(parsedDetSt.request_code).toUpperCase() : ('SG-RT-' + String(Date.now()).slice(-5)),
          member_id: matchedMem.id,
          member_name: matchedMem.name,
          member_phone: matchedMem.phone,
          account_number: '',
          service_code: srTypeSt.indexOf('loan') !== -1 ? 'smart_loans' : (srTypeSt.indexOf('invest') !== -1 ? 'smart_investments' : 'secure_savings'),
          transaction_type: srTypeSt.indexOf('withdraw') !== -1 ? 'withdrawal' : (srTypeSt.indexOf('loan') !== -1 ? 'loan_disbursement' : 'deposit'),
          amount: Math.round(cleanAmtSt),
          purpose: String(parsedDetSt.purpose || parsedDetSt.title || ('Routed from Service Request #' + srId)),
          proposed_beneficiary: String(parsedDetSt.destination || matchedMem.name),
          proposed_channel: String(parsedDetSt.channel || 'MOMO').toUpperCase(),
          intake_reference: 'SR-' + srId,
          status: 'PENDING',
          created_by_id: curStaff.id,
          created_by_name: curStaff.name,
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.transactionRequests.unshift(rtTxObj);
        srRow.status = 'routed';
        saveDb(db);
        return jsonResp(201, { routedTo: 'transaction', record: rtTxObj });
      }
      if (pathOnly === '/api/staff/accounts/duplicate-check' && method === 'GET') {
        return jsonResp(200, { matches: db.members.slice(0, 5).map(sanitizeMember) });
      }
      if (pathOnly === '/api/staff/account-applications' && method === 'POST') {
        var aaDept = normalizeDeptKey(sRoleNow);
        if (aaDept !== 'operations' && aaDept !== 'manager' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Role "' + sRoleNow + '" cannot initiate account applications.' });
        }
        var fullNameApp = String(body.full_legal_name || '').trim();
        var priPhoneApp = normalizePhone(body.primary_phone || '');
        if (!fullNameApp || !priPhoneApp) return jsonResp(400, { error: 'Full legal name and primary phone are required.' });
        var subNowApp = Boolean(body.submit);
        if (subNowApp && (!body.kyc_id_captured || !body.kyc_details_checked || !body.terms_accepted || !body.comm_pref_recorded)) {
          return jsonResp(400, { error: 'Complete all KYC, terms acceptance, and communication preference checks.' });
        }
        var appObj = {
          id: nextId(db),
          application_code: 'ACC-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4),
          member_id: body.member_id || null,
          duplicate_match_id: body.member_id || null,
          full_legal_name: fullNameApp,
          primary_phone: priPhoneApp,
          alternative_contact: String(body.alternative_contact || ''),
          address_location: String(body.address_location || ''),
          national_id: String(body.national_id || ''),
          occupation: String(body.occupation || ''),
          product_type: String(body.product_type || 'Secure Savings'),
          service_team: String(body.service_team || 'savings'),
          kyc_id_captured: body.kyc_id_captured ? 1 : 0,
          kyc_details_checked: body.kyc_details_checked ? 1 : 0,
          terms_accepted: body.terms_accepted ? 1 : 0,
          comm_pref_recorded: body.comm_pref_recorded ? 1 : 0,
          sms_opt_in: body.sms_opt_in === false ? 0 : 1,
          whatsapp_opt_in: body.whatsapp_opt_in ? 1 : 0,
          preferred_channel: String(body.preferred_channel || 'SMS').toUpperCase(),
          status: subNowApp ? 'PENDING_MANAGER' : 'DRAFT',
          created_by_id: curStaff.id,
          created_by_name: curStaff.name,
          opening_balance: 0,
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.accountApplications.unshift(appObj);
        saveDb(db);
        return jsonResp(201, { application: appObj });
      }
      var mAccPutLoc = pathOnly.match(/^\/api\/staff\/account-applications\/(\d+)$/);
      if (mAccPutLoc && method === 'PUT') {
        var updApp = (db.accountApplications || []).find(function (a) { return Number(a.id) === Number(mAccPutLoc[1]); });
        if (!updApp) return jsonResp(404, { error: 'Application not found.' });
        if (['DRAFT', 'RETURNED_FOR_CORRECTION'].indexOf(String(updApp.status)) === -1) {
          return jsonResp(409, { error: 'Only DRAFT or RETURNED_FOR_CORRECTION applications can be edited.' });
        }
        var subEdit = Boolean(body.submit);
        if (body.full_legal_name !== undefined) updApp.full_legal_name = String(body.full_legal_name).trim();
        if (body.primary_phone !== undefined) updApp.primary_phone = normalizePhone(body.primary_phone);
        if (body.address_location !== undefined) updApp.address_location = String(body.address_location).trim();
        if (body.national_id !== undefined) updApp.national_id = String(body.national_id).trim();
        if (body.occupation !== undefined) updApp.occupation = String(body.occupation).trim();
        if (body.product_type !== undefined) updApp.product_type = String(body.product_type).trim();
        if (body.service_team !== undefined) updApp.service_team = String(body.service_team).trim();
        if (subEdit) updApp.status = 'PENDING_MANAGER';
        updApp.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { application: updApp });
      }
      var mAccRevLoc = pathOnly.match(/^\/api\/staff\/account-applications\/(\d+)\/review$/);
      if (mAccRevLoc && method === 'POST') {
        if (normalizeDeptKey(sRoleNow) !== 'manager' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Only Manager or MD & Board can review account applications.' });
        }
        var revApp = (db.accountApplications || []).find(function (a) { return Number(a.id) === Number(mAccRevLoc[1]); });
        if (!revApp) return jsonResp(404, { error: 'Application not found.' });
        var decApp = String(body.decision || '').toLowerCase();
        var rsnApp = String(body.reason || '').trim();
        if ((decApp === 'return' || decApp === 'reject') && rsnApp.length < 4) {
          return jsonResp(400, { error: 'Decision reason is mandatory for return/reject.' });
        }
        revApp.status = decApp === 'approve' ? 'APPROVED_PENDING_SETUP' : (decApp === 'return' ? 'RETURNED_FOR_CORRECTION' : 'REJECTED');
        revApp.reviewed_by_id = curStaff.id;
        revApp.reviewed_by_name = curStaff.name;
        revApp.review_reason = rsnApp || 'Approved by Manager';
        revApp.review_feedback = String(body.review_feedback || rsnApp || '');
        if (decApp === 'approve' && (!revApp.generated_account_number || !/^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(revApp.generated_account_number))) {
          revApp.generated_account_number = generateSigAccountNumberLoc(db, revApp.product_type);
        }
        revApp.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { application: revApp });
      }
      var mAccActLoc = pathOnly.match(/^\/api\/staff\/account-applications\/(\d+)\/activate$/);
      if (mAccActLoc && method === 'POST') {
        var actApp = (db.accountApplications || []).find(function (a) { return Number(a.id) === Number(mAccActLoc[1]); });
        if (!actApp || actApp.status !== 'APPROVED_PENDING_SETUP') {
          return jsonResp(409, { error: 'Application must be Manager-approved before activation.' });
        }
        var actMemId = actApp.member_id;
        if (!actMemId) {
          var exMemMatch = (db.members || []).find(function (m) {
            return normalizePhone(m.phone) === normalizePhone(actApp.primary_phone || '');
          });
          if (exMemMatch) actMemId = exMemMatch.id;
        }
        if (!actMemId) {
          var newMemRow = {
            id: nextId(db),
            name: actApp.full_legal_name,
            phone: actApp.primary_phone,
            email: actApp.email || '',
            national_id: actApp.national_id || '',
            group_name: actApp.address_location || '',
            passHash: actApp.passHash || hashLocalPassword(randomHex(8)),
            status: 'active',
            balance: 0,
            joined_date: todayISO()
          };
          db.members.unshift(newMemRow);
          actMemId = newMemRow.id;
        }
        var newAccRec = {
          id: nextId(db),
          account_number: actApp.generated_account_number,
          member_id: actMemId,
          member_phone: actApp.primary_phone,
          member_name: actApp.full_legal_name,
          product_type: actApp.product_type,
          status: 'ACTIVE',
          balance: 0,
          opened_by: actApp.created_by_name,
          approved_by: actApp.reviewed_by_name,
          activated_at: nowISO(),
          created_at: nowISO()
        };
        db.accounts.unshift(newAccRec);
        actApp.member_id = actMemId;
        actApp.status = 'ACTIVE';
        actApp.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { success: true, account: newAccRec });
      }
      if (pathOnly === '/api/staff/accounts/bulk-import' && method === 'POST') {
        var biDept = normalizeDeptKey(sRoleNow);
        if (biDept !== 'operations' && biDept !== 'manager' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Only Operations, Manager, or Admin can bulk provision accounts.' });
        }
        var biRows = Array.isArray(body.rows) ? body.rows : [];
        if (!biRows.length) return jsonResp(400, { error: 'Provide at least one row to import.' });
        var biMode = String(body.mode || 'activate_now').toLowerCase() === 'pending_approval' ? 'pending_approval' : 'activate_now';
        var biCreated = [];
        var biErrs = [];
        var biSkip = 0;
        biRows.slice(0, 500).forEach(function (r, idx) {
          var bNm = String(r.full_legal_name || r.full_name || r.name || r.client_name || '').trim();
          var bPh = normalizePhone(r.primary_phone || r.phone || r.contact || r.mobile || '');
          var bProd = String(r.product_type || r.product || 'Secure Savings').trim();
          if (bNm.length < 2 || !bPh || bPh.replace(/\D/g, '').length < 9) {
            biSkip += 1;
            biErrs.push({ row: idx + 1, name: bNm, phone: String(r.phone || ''), reason: 'Valid name and phone number required.' });
            return;
          }
          var mFound = (db.members || []).find(function (m) { return normalizePhone(m.phone) === bPh; });
          if (!mFound) {
            mFound = {
              id: nextId(db),
              name: bNm,
              phone: bPh,
              email: String(r.email || '').trim().toLowerCase(),
              national_id: String(r.national_id || r.nin || '').trim(),
              group_name: String(r.address_location || r.location || 'Kampala').trim(),
              passHash: hashLocalPassword(randomHex(8)),
              status: 'active',
              balance: 0,
              joined_date: todayISO()
            };
            db.members.unshift(mFound);
          }
          var customBi = String(r.account_number || '').trim().toUpperCase();
          var biAccNo = /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(customBi) ? customBi : generateSigAccountNumberLoc(db, bProd);
          var biAppCode = 'APP-' + new Date().getUTCFullYear() + '-B' + String(idx + 1).padStart(3, '0') + randomHex(1).toUpperCase();
          db.accountApplications.unshift({
            id: nextId(db),
            application_code: biAppCode,
            member_id: mFound.id,
            full_legal_name: bNm,
            primary_phone: bPh,
            email: mFound.email,
            address_location: mFound.group_name,
            national_id: mFound.national_id,
            product_type: bProd,
            generated_account_number: biMode === 'activate_now' ? biAccNo : '',
            status: biMode === 'activate_now' ? 'ACTIVE' : 'PENDING_MANAGER',
            created_by_id: curStaff.id,
            created_by_name: curStaff.name,
            created_at: nowISO(),
            updated_at: nowISO()
          });
          if (biMode === 'activate_now') {
            db.accounts.unshift({
              id: nextId(db),
              account_number: biAccNo,
              member_id: mFound.id,
              member_phone: bPh,
              member_name: bNm,
              product_type: bProd,
              status: 'ACTIVE',
              balance: 0,
              opened_by: curStaff.name,
              approved_by: curStaff.name,
              activated_at: nowISO(),
              created_at: nowISO()
            });
          }
          biCreated.push({
            member_id: mFound.id,
            full_legal_name: bNm,
            primary_phone: bPh,
            product_type: bProd,
            account_number: biMode === 'activate_now' ? biAccNo : 'Pending Approval',
            application_code: biAppCode,
            status: biMode === 'activate_now' ? 'ACTIVE' : 'PENDING_MANAGER'
          });
        });
        saveDb(db);
        return jsonResp(201, {
          success: true,
          mode: biMode,
          importedCount: biCreated.length,
          skippedCount: biSkip,
          createdAccounts: biCreated,
          errors: biErrs,
          message: biCreated.length + ' client account(s) provisioned.'
        });
      }
      if (pathOnly === '/api/staff/transaction-requests' && method === 'POST') {
        var txInitDept = normalizeDeptKey(sRoleNow);
        if (txInitDept !== 'operations' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Role "' + sRoleNow + '" cannot initiate transaction requests.' });
        }
        var trId = nextId(db);
        var txAmtVal = Math.round(Number(body.amount || 0));
        if (!txAmtVal || txAmtVal <= 0) return jsonResp(400, { error: 'Member and positive UGX amount are required.' });
        var limSimple = Number((db.opsLimits && db.opsLimits.finance_simple_tx_limit) || 1000000);
        var isSimpleTx = txAmtVal <= limSimple;
        var txStatus = body.submit === false ? 'DRAFT' : (isSimpleTx ? 'APPROVED_AWAITING_FINANCE' : 'PENDING');
        var txTier = isSimpleTx ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL';
        var stCh = String(body.proposed_channel || 'Mobile Money');
        var stChUp = stCh.toUpperCase();
        var stSrc = stChUp.indexOf('BANK') !== -1
          ? String(body.bank_account_no || body.payment_source || '').trim()
          : (stChUp.indexOf('MOMO') !== -1 || stChUp.indexOf('MOBILE') !== -1 ? String(body.payment_phone || body.payment_source || '').trim() : '');
        var stRawRef = String(body.intake_reference || '').trim();
        var stFullRef = stSrc ? ((stChUp.indexOf('BANK') !== -1 ? 'Bank Acc: ' : 'MoMo: ') + stSrc + (stRawRef ? ' | Ref: ' + stRawRef : '')).slice(0, 120) : stRawRef;
        var stPurpose = String(body.purpose || '');
        if (stSrc && stPurpose.indexOf(stSrc) === -1) {
          stPurpose = (stPurpose ? stPurpose + ' ' : '') + '(' + (stChUp.indexOf('BANK') !== -1 ? 'Bank Acc No: ' : 'MoMo No: ') + stSrc + ')';
        }
        var memTxMatch = (db.members || []).find(function (m) { return Number(m.id) === Number(body.member_id); });
        var accTxMatch = (db.accounts || []).find(function (a) { return body.account_id && Number(a.id) === Number(body.account_id); });
        var trObj = {
          id: trId,
          request_code: 'SG-' + new Date().getUTCFullYear() + '-' + String(trId).padStart(5, '0'),
          member_id: Number(body.member_id || 1),
          member_name: String(body.member_name || (memTxMatch && memTxMatch.name) || 'Member'),
          member_phone: String(body.member_phone || (memTxMatch && memTxMatch.phone) || ''),
          account_id: body.account_id || (accTxMatch && accTxMatch.id) || null,
          account_number: String(body.account_number || (accTxMatch && accTxMatch.account_number) || ''),
          service_code: String(body.service_code || 'smart_loans').toLowerCase(),
          service_team: String(body.service_team || 'smart_loans').toLowerCase(),
          transaction_type: String(body.transaction_type || 'loan_disbursement').toLowerCase(),
          amount: txAmtVal,
          routing_tier: txTier,
          purpose: stPurpose,
          proposed_beneficiary: String(body.proposed_beneficiary || (memTxMatch && memTxMatch.name) || ''),
          proposed_channel: stCh,
          intake_reference: stFullRef,
          status: txStatus,
          created_by_id: curStaff.id,
          created_by_name: curStaff.name,
          created_by_role: sRoleNow,
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.transactionRequests.unshift(trObj);
        saveDb(db);
        return jsonResp(201, { request: trObj, routing_tier: txTier, ledger_impact: 'NONE' });
      }
      var mTxPutLoc = pathOnly.match(/^\/api\/staff\/transaction-requests\/(\d+)$/);
      if (mTxPutLoc && method === 'PUT') {
        var updTx = (db.transactionRequests || []).find(function (t) { return Number(t.id) === Number(mTxPutLoc[1]); });
        if (!updTx) return jsonResp(404, { error: 'Transaction request not found.' });
        if (['DRAFT', 'RETURNED_FOR_CORRECTION'].indexOf(String(updTx.status)) === -1) {
          return jsonResp(409, { error: 'Only DRAFT or RETURNED_FOR_CORRECTION requests can be modified.' });
        }
        var updTxAmt = body.amount !== undefined ? Math.round(Number(body.amount || 0)) : Number(updTx.amount);
        var limS2 = Number((db.opsLimits && db.opsLimits.finance_simple_tx_limit) || 1000000);
        var subTxEdit = Boolean(body.submit);
        var isSimp2 = subTxEdit && updTxAmt <= limS2;
        updTx.amount = updTxAmt;
        if (body.purpose !== undefined) updTx.purpose = String(body.purpose).trim();
        if (body.proposed_beneficiary !== undefined) updTx.proposed_beneficiary = String(body.proposed_beneficiary).trim();
        if (body.proposed_channel !== undefined) updTx.proposed_channel = String(body.proposed_channel).trim();
        if (body.intake_reference !== undefined) updTx.intake_reference = String(body.intake_reference).trim();
        if (subTxEdit) {
          updTx.status = isSimp2 ? 'APPROVED_AWAITING_FINANCE' : 'PENDING';
          updTx.routing_tier = isSimp2 ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL';
        }
        updTx.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { request: updTx });
      }
      var mTxDecLoc = pathOnly.match(/^\/api\/staff\/transaction-requests\/(\d+)\/decision$/);
      if (mTxDecLoc && method === 'POST') {
        if (normalizeDeptKey(sRoleNow) !== 'manager' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Only Manager or MD & Board can decide transaction requests.' });
        }
        var txRowLoc = (db.transactionRequests || []).find(function (t) { return Number(t.id) === Number(mTxDecLoc[1]); });
        if (!txRowLoc) return jsonResp(404, { error: 'Request not found.' });
        var txDecStr = String(body.decision || '').toLowerCase();
        var txRsnStr = String(body.reason || '').trim();
        if ((txDecStr === 'return' || txDecStr === 'reject') && txRsnStr.length < 4) {
          return jsonResp(400, { error: 'Mandatory decision reason required.' });
        }
        txRowLoc.status = txDecStr === 'approve' ? 'APPROVED_AWAITING_FINANCE' : (txDecStr === 'return' ? 'RETURNED_FOR_CORRECTION' : 'REJECTED');
        txRowLoc.manager_id = curStaff.id;
        txRowLoc.manager_name = curStaff.name;
        txRowLoc.manager_decision_at = nowISO();
        txRowLoc.decision_reason = txRsnStr || 'Approved for Finance';
        txRowLoc.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { request: txRowLoc, receipt_issued: false, ledger_impact: 'NONE' });
      }
      if (pathOnly === '/api/staff/finance-executions' && method === 'POST') {
        if (normalizeDeptKey(sRoleNow) !== 'finance' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Only Finance or MD & Board can execute approved disbursements/receipts.' });
        }
        var fxReqId = Number(body.request_id || 0);
        var fxReq = (db.transactionRequests || []).find(function (t) { return Number(t.id) === fxReqId; });
        if (!fxReq) return jsonResp(404, { error: 'Request not found.' });
        if (['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS'].indexOf(fxReq.status) === -1) {
          return jsonResp(403, { error: 'Finance cannot execute unapproved request (' + fxReq.status + ').' });
        }
        var fxAct = String(body.action || 'confirm').toLowerCase();
        if (fxAct === 'fail') {
          fxReq.status = 'FAILED';
          fxReq.updated_at = nowISO();
          saveDb(db);
          return jsonResp(200, { success: true, status: 'FAILED', ledger_posted: false, receipt_issued: false });
        }
        var fxAmt = Math.round(Number(body.actual_amount || 0));
        var fxBen = String(body.actual_beneficiary || fxReq.proposed_beneficiary || '').trim();
        if (!fxAmt || fxAmt !== Number(fxReq.amount) || fxBen.toLowerCase() !== String(fxReq.proposed_beneficiary || fxReq.member_name).toLowerCase()) {
          fxReq.status = 'RETURNED_FOR_CORRECTION';
          fxReq.requires_reapproval = 1;
          fxReq.updated_at = nowISO();
          saveDb(db);
          return jsonResp(409, { error: 'Amount or beneficiary mismatch with Manager approval. Returned for re-approval.', returnedForReapproval: true });
        }
        var fxCh = String(body.actual_channel || fxReq.proposed_channel || 'Mobile Money');
        var fxRef = String(body.provider_tx_id || '').trim();
        if (fxCh.toLowerCase() === 'cash' && !body.evidence_key && !body.evidence_url) {
          return jsonResp(400, { error: 'Cash execution requires a signed voucher / evidence key.' });
        }
        if (fxCh.toLowerCase() !== 'cash' && fxRef.length < 4) {
          return jsonResp(400, { error: fxCh + ' requires actual provider transaction reference.' });
        }
        var sigMapLoc = {
          smart_investments: '0201', investment: '0201',
          secure_savings: '0202', savings: '0202',
          smart_loans: '0203', loans: '0203',
          saving_cycles: '0204', cycles: '0204',
          advisory: '0205', business_consultation: '0205', business_partnership: '0205'
        };
        var srvCodeSigLoc = sigMapLoc[String(fxReq.service_code || '').toLowerCase()] || '0202';
        var dtNowLoc = new Date();
        var mmyyLoc = String(dtNowLoc.getUTCMonth() + 1).padStart(2, '0') + String(dtNowLoc.getUTCFullYear()).slice(-2);
        var seqLoc = (db.receipts || []).length + 1;
        var rcpNoLoc = 'SIG-' + srvCodeSigLoc + '-' + mmyyLoc + '-' + String(seqLoc).padStart(4, '0');
        var mObjLoc = db.members.find(function (m) { return Number(m.id) === Number(fxReq.member_id); });
        var curBalLoc = Number((mObjLoc && mObjLoc.balance) || 0);
        var isCredLoc = String(fxReq.transaction_type || '').toLowerCase().indexOf('deposit') !== -1 || String(fxReq.transaction_type || '').toLowerCase().indexOf('repayment') !== -1;
        var nxtBalLoc = (mObjLoc && String(fxReq.service_code || '') === 'secure_savings')
          ? (isCredLoc ? curBalLoc + fxAmt : Math.max(0, curBalLoc - fxAmt))
          : curBalLoc;
        if (mObjLoc && String(fxReq.service_code || '') === 'secure_savings') {
          mObjLoc.balance = nxtBalLoc;
        }
        db.financeExecutions.unshift({
          id: nextId(db),
          request_id: fxReqId,
          request_code: fxReq.request_code,
          finance_user_id: curStaff.id,
          finance_user_name: curStaff.name,
          actual_channel: fxCh,
          provider: String(body.provider || fxCh),
          provider_tx_id: fxRef || String(body.evidence_key || ''),
          actual_amount: fxAmt,
          actual_beneficiary: fxBen,
          execution_timestamp: nowISO(),
          status: 'EXECUTED_POSTED',
          created_at: nowISO()
        });
        var newRcpRec = {
          id: nextId(db),
          receipt_number: rcpNoLoc,
          request_id: fxReqId,
          member_id: fxReq.member_id,
          member_name: fxReq.member_name,
          member_phone: fxReq.member_phone,
          account_number: fxReq.account_number || '',
          service_name: fxReq.service_code,
          service_code: srvCodeSigLoc,
          client_national_id: (mObjLoc && mObjLoc.national_id) || '',
          transaction_type: fxReq.transaction_type,
          amount: fxAmt,
          balance_after: nxtBalLoc,
          payment_reference: fxRef || String(body.evidence_key || ''),
          provider_tx_id: fxRef || rcpNoLoc,
          channel: fxCh,
          provider: String(body.provider || fxCh),
          issued_at: nowISO(),
          issued_by_name: curStaff.name,
          approved_by_name: fxReq.manager_name || 'Auto-Routed (Simple Tx)',
          status: 'EXECUTED_POSTED'
        };
        db.receipts.unshift(newRcpRec);
        fxReq.status = 'EXECUTED_POSTED';
        fxReq.receipt_number = rcpNoLoc;
        fxReq.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { success: true, receipt: newRcpRec, notificationDelivery: { smsStatus: 'SENT', whatsappStatus: 'SKIPPED' } });
      }
      var mEnqLoc = pathOnly.match(/^\/api\/staff\/enquiries\/(\d+)$/);
      if (mEnqLoc && method === 'PUT') {
        var enqLoc = (db.advisoryEnquiries || []).find(function (e) { return Number(e.id) === Number(mEnqLoc[1]); });
        if (!enqLoc) return jsonResp(404, { error: 'Enquiry not found.' });
        if (body.status) enqLoc.status = String(body.status);
        if (body.assigned_staff_name !== undefined) enqLoc.assigned_staff_name = String(body.assigned_staff_name);
        if (body.notes !== undefined) enqLoc.notes = String(body.notes);
        enqLoc.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { enquiry: enqLoc, balance_impact: 0 });
      }
      if (pathOnly === '/api/staff/comms/send-single' && method === 'POST') {
        db.deliveries.unshift({
          id: nextId(db),
          category: String(body.category || 'payment_demand'),
          channel: String(body.channel || 'SMS').toUpperCase(),
          recipient_phone: normalizePhone(body.recipient_phone || ''),
          recipient_name: String(body.recipient_name || 'Member'),
          message_body: String(body.body || ''),
          sender_name: curStaff.name,
          provider_message_id: 'GW-SMS-' + Date.now().toString(36).toUpperCase(),
          delivery_status: 'SENT',
          sent_at: nowISO(),
          created_at: nowISO()
        });
        saveDb(db);
        return jsonResp(200, { success: true, smsStatus: 'SENT' });
      }
      if (pathOnly === '/api/staff/backups/verify' && method === 'POST') {
        return jsonResp(200, { success: true, databaseMode: 'standalone', verifiedAt: nowISO() });
      }
      if (pathOnly === '/api/staff/group-chat' && method === 'GET') {
        var qGc = decodeURIComponent(String((url.split('channel=')[1] || '').split('&')[0]) || 'general').trim().toLowerCase();
        if (qGc === 'leadership' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Access denied: #leadership channel is restricted to MD & Admin.' });
        }
        var msgs = (db.staffGroupMessages || []).filter(function (m) {
          if (qGc && qGc !== 'all') return m.channel === qGc;
          return isMdOrAdminRole(sRoleNow) || m.channel !== 'leadership';
        });
        return jsonResp(200, {
          messages: msgs.slice(-100),
          onlineUsers: [{ id: curStaff.id, name: curStaff.name, role: sRoleNow, dept: normalizeDeptKey(sRoleNow) }],
          channels: ['general', 'operations', 'manager', 'finance', 'tech_market'].concat(isMdOrAdminRole(sRoleNow) ? ['leadership'] : [])
        });
      }
      if (pathOnly === '/api/staff/group-chat' && method === 'POST') {
        var gcPostCh = String(body.channel || 'general').trim().toLowerCase();
        if (gcPostCh === 'leadership' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Access denied: #leadership channel is restricted to MD & Admin.' });
        }
        var gcTxt = String(body.message || '').trim().slice(0, 2000);
        if (!gcTxt && !body.attachment_url) return jsonResp(400, { error: 'Message text or image is required.' });
        db.staffGroupMessages = db.staffGroupMessages || [];
        var gcRow = {
          id: nextId(db),
          message_code: 'SGC-' + Date.now().toString(36).toUpperCase(),
          channel: gcPostCh,
          sender_id: curStaff.id,
          sender_name: curStaff.name,
          sender_role: normalizeDeptKey(sRoleNow),
          message: gcTxt,
          reply_to_id: body.reply_to_id ? Number(body.reply_to_id) : null,
          reference_code: String(body.reference_code || ''),
          attachment_url: sanitizeUrl(String(body.attachment_url || ''), '', true),
          client_msg_id: String(body.client_msg_id || ''),
          created_at: nowISO()
        };
        db.staffGroupMessages.push(gcRow);
        saveDb(db);
        return jsonResp(201, { message: gcRow });
      }
      var mGcLoc = pathOnly.match(/^\/api\/staff\/group-chat\/(\d+)$/);
      if (mGcLoc && (method === 'PUT' || method === 'DELETE')) {
        var gcIdLoc = Number(mGcLoc[1]);
        var gcMsgRow = (db.staffGroupMessages || []).find(function (m) { return Number(m.id) === gcIdLoc; });
        if (!gcMsgRow) return jsonResp(404, { error: 'Message not found.' });
        if (String(gcMsgRow.channel || '') === 'leadership' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Access denied.' });
        }
        if (method === 'PUT') {
          if (Number(gcMsgRow.sender_id) !== Number(curStaff.id)) {
            return jsonResp(403, { error: 'You can only edit your own sent messages.' });
          }
          if (Number(gcMsgRow.is_deleted || 0) === 1) return jsonResp(400, { error: 'Deleted messages cannot be edited.' });
          var gcEdTxt = String(body.message || '').trim().slice(0, 2000);
          if (!gcEdTxt && !gcMsgRow.attachment_url) return jsonResp(400, { error: 'Message cannot be empty.' });
          gcMsgRow.message = gcEdTxt;
          gcMsgRow.is_edited = 1;
          gcMsgRow.edited_at = nowISO();
          saveDb(db);
          return jsonResp(200, { message: gcMsgRow });
        }
        if (Number(gcMsgRow.sender_id) !== Number(curStaff.id) && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'You can only delete your own sent messages.' });
        }
        gcMsgRow.message = 'This message was deleted';
        gcMsgRow.attachment_url = '';
        gcMsgRow.is_deleted = 1;
        gcMsgRow.deleted_at = nowISO();
        gcMsgRow.deleted_by_name = curStaff.name;
        saveDb(db);
        return jsonResp(200, { success: true, message: gcMsgRow });
      }
      if (pathOnly === '/api/staff/client-chat' && method === 'GET') {
        var ccDeptLoc = normalizeDeptKey(sRoleNow);
        if (!isMdOrAdminRole(sRoleNow) && ccDeptLoc !== 'operations') return jsonResp(403, { error: 'Access denied: Client Live Chat is restricted to Operations and MD & Admin.' });
        var hideBalLoc = !isMdOrAdminRole(sRoleNow) && ccDeptLoc === 'operations';
        var allCsm = db.clientSupportMessages || [];
        var threads = db.members.map(function (m) {
          var memMsgs = allCsm.filter(function (c) { return Number(c.member_id) === Number(m.id); });
          var lastM = memMsgs[memMsgs.length - 1];
          return {
            member_id: m.id,
            member_name: m.name,
            member_phone: m.phone,
            balance: hideBalLoc ? null : (m.balance || 0),
            balance_hidden: hideBalLoc,
            status: m.status || 'active',
            unread_count: memMsgs.filter(function (c) { return c.sender_type === 'member' && !c.is_read_by_admin && Number(c.is_deleted || 0) === 0; }).length,
            last_message: lastM ? (Number(lastM.is_deleted || 0) === 1 ? 'This message was deleted' : lastM.message) : '',
            last_sender_type: lastM ? lastM.sender_type : '',
            last_at: lastM ? lastM.created_at : ''
          };
        });
        return jsonResp(200, { threads: threads, balance_hidden: hideBalLoc, totalUnread: threads.reduce(function (a, t) { return a + t.unread_count; }, 0) });
      }
      var mCcReadLoc = pathOnly.match(/^\/api\/staff\/client-chat\/(\d+)\/read$/);
      if (mCcReadLoc && method === 'POST') {
        var ccReadDeptLoc = normalizeDeptKey(sRoleNow);
        if (!isMdOrAdminRole(sRoleNow) && ccReadDeptLoc !== 'operations') return jsonResp(403, { error: 'Access denied.' });
        (db.clientSupportMessages || []).forEach(function (c) {
          if (Number(c.member_id) === Number(mCcReadLoc[1]) && c.sender_type === 'member') c.is_read_by_admin = 1;
        });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      var mCcMsgLoc = pathOnly.match(/^\/api\/staff\/client-chat\/(\d+)\/(\d+)$/);
      if (mCcMsgLoc && (method === 'PUT' || method === 'DELETE')) {
        var ccMutDeptLoc = normalizeDeptKey(sRoleNow);
        if (!isMdOrAdminRole(sRoleNow) && ccMutDeptLoc !== 'operations') return jsonResp(403, { error: 'Access denied.' });
        var cLocMemId = Number(mCcMsgLoc[1]);
        var cLocMsgId = Number(mCcMsgLoc[2]);
        var cLocRow = (db.clientSupportMessages || []).find(function (c) {
          return Number(c.id) === cLocMsgId && Number(c.member_id) === cLocMemId;
        });
        if (!cLocRow) return jsonResp(404, { error: 'Message not found.' });
        if (method === 'PUT') {
          if (String(cLocRow.sender_type || '').toLowerCase() !== 'admin') {
            return jsonResp(403, { error: 'You can only edit SHIMOGY Staff/Admin messages.' });
          }
          if (Number(cLocRow.is_deleted || 0) === 1) return jsonResp(400, { error: 'Deleted messages cannot be edited.' });
          var admEdTxt = String(body.message || '').trim().slice(0, 2000);
          if (!admEdTxt) return jsonResp(400, { error: 'Message cannot be empty.' });
          cLocRow.message = admEdTxt;
          cLocRow.is_edited = 1;
          cLocRow.edited_at = nowISO();
          saveDb(db);
          return jsonResp(200, { message: cLocRow });
        }
        if (!isMdOrAdminRole(sRoleNow) && Number(cLocRow.sender_id) !== Number(curStaff.id)) {
          return jsonResp(403, { error: 'Operations can only delete their own messages.' });
        }
        cLocRow.message = 'This message was deleted';
        cLocRow.attachment_url = '';
        cLocRow.is_deleted = 1;
        cLocRow.deleted_at = nowISO();
        cLocRow.deleted_by_name = curStaff.name;
        saveDb(db);
        return jsonResp(200, { success: true, message: cLocRow });
      }
      var mCcLoc = pathOnly.match(/^\/api\/staff\/client-chat\/(\d+)$/);
      if (mCcLoc) {
        var ccOpenDeptLoc = normalizeDeptKey(sRoleNow);
        if (!isMdOrAdminRole(sRoleNow) && ccOpenDeptLoc !== 'operations') return jsonResp(403, { error: 'Access denied.' });
        var hideBalOpenLoc = !isMdOrAdminRole(sRoleNow) && ccOpenDeptLoc === 'operations';
        var targetMId = Number(mCcLoc[1]);
        var tMem = db.members.find(function (m) { return m.id === targetMId; });
        if (!tMem) return jsonResp(404, { error: 'Client not found.' });
        if (method === 'GET') {
          var sanMem = sanitizeMember(tMem);
          if (hideBalOpenLoc && sanMem) sanMem.balance = null;
          return jsonResp(200, {
            member: sanMem,
            balance_hidden: hideBalOpenLoc,
            messages: (db.clientSupportMessages || []).filter(function (c) { return Number(c.member_id) === targetMId; })
          });
        }
        if (method === 'POST') {
          var admReply = String(body.message || '').trim().slice(0, 2000);
          if (!admReply) return jsonResp(400, { error: 'Reply message cannot be empty.' });
          db.clientSupportMessages = db.clientSupportMessages || [];
          var admRow = {
            id: nextId(db),
            message_code: 'CSM-' + Date.now().toString(36).toUpperCase(),
            member_id: tMem.id,
            member_name: tMem.name,
            member_phone: tMem.phone,
            sender_type: 'admin',
            sender_id: curStaff.id,
            sender_name: curStaff.name,
            message: admReply,
            attachment_url: '',
            is_read_by_admin: 1,
            is_read_by_member: 0,
            client_msg_id: String(body.client_msg_id || ''),
            created_at: nowISO()
          };
          db.clientSupportMessages.push(admRow);
          saveDb(db);
          return jsonResp(201, { message: admRow });
        }
      }
      if (pathOnly === '/api/staff/users' && method === 'POST') {
        if (!isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Only MD & Board / Admin can add staff accounts.' });
        var suEmail = String(body.email || '').trim().toLowerCase();
        var suName = String(body.name || '').trim();
        var suRole = String(body.role || 'operations').trim().toLowerCase();
        var suPass = String(body.password || '');
        if (!suEmail || suEmail.indexOf('@') === -1 || !suName) return jsonResp(400, { error: 'Valid name and email are required.' });
        if (suPass && suPass.length < 8) return jsonResp(400, { error: 'Staff password must be at least 8 characters.' });
        if (db.admins.some(function (a) { return a.email.toLowerCase() === suEmail; })) return jsonResp(409, { error: 'That email already exists.' });
        var suCreated = {
          id: nextId(db),
          email: suEmail,
          name: suName,
          role: ['admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market'].includes(suRole) ? suRole : 'operations',
          service_team: String(body.service_team || ''),
          approval_limit: Math.max(0, Math.round(Number(body.approval_limit || 0) || 0)),
          is_active: 1,
          phone: String(body.phone || '').trim(),
          staff_code: 'STF-' + suRole.slice(0, 3).toUpperCase() + '-' + randomHex(2).toUpperCase(),
          passHash: suPass ? hashLocalPassword(suPass) : hashLocalPassword(randomHex(8)),
          created_at: nowISO()
        };
        db.admins.push(suCreated);
        saveDb(db);
        return jsonResp(201, { id: suCreated.id, email: suCreated.email, name: suCreated.name, role: suCreated.role, service_team: suCreated.service_team, staff_code: suCreated.staff_code });
      }
      var mSuLoc = pathOnly.match(/^\/api\/staff\/users\/(\d+)$/);
      if (mSuLoc) {
        if (!isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Only MD & Board / Admin can manage staff accounts.' });
        var suIdLoc = Number(mSuLoc[1]);
        var suRowLoc = db.admins.find(function (a) { return a.id === suIdLoc; });
        if (!suRowLoc) return jsonResp(404, { error: 'Staff account not found.' });
        if (method === 'PUT') {
          var nextSuEm = body.email !== undefined ? String(body.email || '').trim().toLowerCase() : suRowLoc.email;
          var nextSuRl = body.role !== undefined ? String(body.role || '').trim().toLowerCase() : (suRowLoc.role || 'operations');
          var nextSuAc = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(suRowLoc.is_active === 0 ? 0 : 1);
          if (suIdLoc === curStaff.id && nextSuAc === 0) return jsonResp(400, { error: 'You cannot suspend your own signed-in account.' });
          if (suIdLoc === curStaff.id && !isMdOrAdminRole(nextSuRl)) return jsonResp(400, { error: 'You cannot downgrade your own MD / Admin role.' });
          if (db.admins.some(function (a) { return a.id !== suIdLoc && a.email.toLowerCase() === nextSuEm; })) {
            return jsonResp(409, { error: 'Another staff or admin account already uses that email.' });
          }
          suRowLoc.email = nextSuEm;
          if (body.name) suRowLoc.name = String(body.name).trim();
          suRowLoc.role = ['admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market'].includes(nextSuRl) ? nextSuRl : suRowLoc.role;
          if (body.service_team !== undefined) suRowLoc.service_team = String(body.service_team || '');
          if (body.approval_limit !== undefined) suRowLoc.approval_limit = Math.max(0, Math.round(Number(body.approval_limit) || 0));
          suRowLoc.is_active = nextSuAc;
          if (body.phone !== undefined) suRowLoc.phone = String(body.phone || '').trim();
          if (body.password && String(body.password).length >= 8) suRowLoc.passHash = hashLocalPassword(String(body.password));
          saveDb(db);
          return jsonResp(200, { success: true });
        }
        if (method === 'DELETE') {
          if (suIdLoc === curStaff.id) return jsonResp(400, { error: 'You cannot delete the currently signed-in account.' });
          var actAdms = db.admins.filter(function (a) { return isMdOrAdminRole(a.role) && Number(a.is_active === 0 ? 0 : 1) === 1; });
          if (isMdOrAdminRole(suRowLoc.role) && Number(suRowLoc.is_active === 0 ? 0 : 1) === 1 && actAdms.length <= 1) {
            return jsonResp(400, { error: 'At least one active administrator account must remain.' });
          }
          db.admins = db.admins.filter(function (a) { return a.id !== suIdLoc; });
          saveDb(db);
          return jsonResp(200, { success: true });
        }
      }
      if (pathOnly === '/api/staff/reports/export' && method === 'GET') {
        var expType = 'audit';
        var expFmt = 'csv';
        try {
          var expQs = url.indexOf('?') !== -1 ? url.slice(url.indexOf('?') + 1) : '';
          var expP = new URLSearchParams(expQs);
          expType = String(expP.get('type') || 'audit').toLowerCase();
          expFmt = String(expP.get('format') || 'csv').toLowerCase();
        } catch (_e) {}
        var expDept = normalizeDeptKey(sRoleNow);
        var expIsMd = isMdOrAdminRole(sRoleNow);
        var allowedByRoleLoc = {
          operations: ['ops_summary', 'transactions', 'tx', 'enquiries', 'account_applications', 'appointments', 'deliveries', 'tasks'],
          manager: ['ops_summary', 'transactions', 'tx', 'enquiries', 'account_applications', 'appointments', 'deliveries', 'tasks', 'audit', 'internal_expenses'],
          finance: ['ledger', 'receipts', 'executions', 'internal_expenses', 'transactions', 'tx'],
          tech_market: ['cms_summary', 'plans', 'cycles', 'updates', 'hero_slides', 'testimonials']
        };
        if (!expIsMd) {
          var allowedListLoc = allowedByRoleLoc[expDept] || [];
          if (allowedListLoc.indexOf(expType) === -1) {
            return jsonResp(403, { error: 'Access denied: your department cannot export "' + expType + '".' });
          }
        }
        var rowsMap = {
          audit: db.auditEvents || [],
          tx: db.transactionRequests || [],
          transactions: db.transactionRequests || [],
          ops_summary: db.transactionRequests || [],
          accounts: db.accounts || [],
          account_applications: db.accountApplications || [],
          appointments: db.scheduledAppointments || [],
          internal_expenses: db.internalExpenses || [],
          tasks: db.staffTasks || [],
          enquiries: db.advisoryEnquiries || [],
          deliveries: db.deliveries || [],
          receipts: db.receipts || [],
          ledger: db.ledgerEntries || [],
          executions: db.financeExecutions || [],
          plans: db.plans || [],
          cycles: db.publicCycles || [],
          updates: db.updates || [],
          hero_slides: db.heroSlides || [],
          testimonials: db.testimonials || [],
          cms_summary: db.plans || []
        };
        var expRows = rowsMap[expType] || [];
        if (expFmt === 'json') {
          return jsonResp(200, { exported_at: nowISO(), type: expType, count: expRows.length, rows: expRows });
        }
        var escH = function (v) {
          return String(v === undefined || v === null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        };
        var keys = expRows.length ? Object.keys(expRows[0]) : ['empty'];
        if (expFmt === 'word' || expFmt === 'excel') {
          var thH = '<tr>' + keys.map(function (k) { return '<th>' + escH(k) + '</th>'; }).join('') + '</tr>';
          var tbH = expRows.map(function (r) {
            return '<tr>' + keys.map(function (k) { return '<td>' + escH(r[k]) + '</td>'; }).join('') + '</tr>';
          }).join('');
          var docStr = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Calibri,Arial,sans-serif;padding:20px;}table{border-collapse:collapse;width:100%;}th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;font-size:12px;}th{background:#0B1941;color:#fff;}</style></head><body><h2>SHIMOGY Investment Group Ltd — ' + escH(expType.toUpperCase()) + ' Report</h2><table><thead>' + thH + '</thead><tbody>' + tbH + '</tbody></table></body></html>';
          var extStr = expFmt === 'word' ? 'doc' : 'xls';
          return jsonResp(200, { filename: 'shimogy_' + expType + '_' + todayISO() + '.' + extStr, csv: docStr, count: expRows.length });
        }
        var lines = [keys.join(',')].concat(expRows.map(function (r) {
          return keys.map(function (k) {
            var s = String(r[k] === undefined || r[k] === null ? '' : r[k]);
            if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
            return '"' + s.replace(/"/g, '""') + '"';
          }).join(',');
        }));
        return jsonResp(200, { filename: 'shimogy-' + expType + '-' + todayISO() + '.csv', csv: lines.join('\n'), count: expRows.length });
      }
      if (pathOnly === '/api/staff/ops/client-lookup' && method === 'GET') {
        var lkDeptLoc = normalizeDeptKey(sRoleNow);
        if (lkDeptLoc !== 'operations' && lkDeptLoc !== 'manager' && !isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Operations client lookup only.' });
        var rawQLoc = '';
        var rawAccQLoc = '';
        try {
          var uspLoc = new URLSearchParams(url.split('?')[1] || '');
          rawQLoc = String(uspLoc.get('q') || uspLoc.get('account') || uspLoc.get('account_number') || uspLoc.get('phone') || '').trim();
          rawAccQLoc = String(uspLoc.get('account') || uspLoc.get('account_number') || '').trim();
        } catch (_e) {}
        var isAccQ = /^S(?:IG|HM)-/i.test(rawQLoc) || Boolean(rawAccQLoc);
        var cleanPhLoc = normalizePhone(rawQLoc);
        if (!rawQLoc || (!isAccQ && cleanPhLoc.length < 9 && rawQLoc.length < 6)) {
          return jsonResp(400, { error: 'Enter a registered Phone Number or SHIMOGY Account Number (e.g. SIG-0202-0001-0001).' });
        }
        var mLk = null;
        if (isAccQ) {
          var accLkMatch = (db.accounts || []).find(function (a) {
            return String(a.account_number || '').trim().toUpperCase() === (rawAccQLoc || rawQLoc).toUpperCase();
          });
          if (accLkMatch && accLkMatch.member_id) {
            mLk = db.members.find(function (m) { return Number(m.id) === Number(accLkMatch.member_id); }) || null;
          }
        }
        if (!mLk && cleanPhLoc.length >= 9) {
          mLk = db.members.find(function (m) { return normalizePhone(m.phone) === cleanPhLoc; }) || null;
        }
        if (!mLk) return jsonResp(404, { verified: false, error: 'No client record matched that Phone Number or Account Number.' });
        var mLkAccs = (db.accounts || []).filter(function (a) { return Number(a.member_id) === Number(mLk.id); });
        var ltLk = (db.transactionRequests || []).find(function (t) { return Number(t.member_id) === Number(mLk.id) || normalizePhone(t.member_phone) === normalizePhone(mLk.phone); }) || null;
        return jsonResp(200, {
          verified: true,
          member: { id: mLk.id, name: mLk.name, phone: mLk.phone, status: mLk.status || 'active', balance: mLk.balance || 0 },
          accounts: mLkAccs.map(function (a) {
            return { id: a.id, account_number: a.account_number, product_type: a.product_type, status: a.status };
          }),
          last_transaction: ltLk ? {
            type: ltLk.transaction_type,
            amount: ltLk.amount,
            number: ltLk.request_code || ltLk.account_number || '',
            service: ltLk.service_code,
            date: ltLk.updated_at || ltLk.created_at,
            status: ltLk.status
          } : null
        });
      }
      if (pathOnly === '/api/staff/manager/client-by-account' && method === 'GET') {
        if (normalizeDeptKey(sRoleNow) !== 'manager' && !isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Manager or MD & Board only.' });
        var accQLoc = '';
        try {
          var uspMgr = new URLSearchParams(url.split('?')[1] || '');
          accQLoc = String(uspMgr.get('account') || uspMgr.get('account_number') || '').trim().toUpperCase();
        } catch (_e) {}
        if (!accQLoc) return jsonResp(400, { error: 'Account number is required.' });
        var accHit = (db.accounts || []).find(function (a) { return String(a.account_number || '').trim().toUpperCase() === accQLoc; });
        if (!accHit || !accHit.member_id) return jsonResp(404, { error: 'Account number not found.' });
        var hitMid = Number(accHit.member_id);
        return jsonResp(200, {
          member: sanitizeMember(db.members.find(function (m) { return Number(m.id) === hitMid; }) || null),
          accounts: (db.accounts || []).filter(function (a) { return Number(a.member_id) === hitMid; }),
          investments: (db.investments || []).filter(function (i) { return Number(i.member_id) === hitMid; }),
          savings: (db.savings || []).filter(function (s) { return Number(s.member_id) === hitMid; }),
          loans: (db.loans || []).filter(function (l) { return Number(l.member_id) === hitMid; }),
          cycles: (db.memberCycles || []).filter(function (c) { return Number(c.member_id) === hitMid; }),
          receipts: (db.receipts || []).filter(function (r) { return Number(r.member_id) === hitMid; }),
          transaction_requests: (db.transactionRequests || []).filter(function (t) { return Number(t.member_id) === hitMid; })
        });
      }
      if (pathOnly === '/api/staff/appointments' && method === 'POST') {
        var aptDeptLoc = normalizeDeptKey(sRoleNow);
        if (aptDeptLoc !== 'operations' && aptDeptLoc !== 'manager' && !isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Access denied.' });
        var newAptLoc = {
          id: nextId(db),
          appointment_code: 'APT-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4),
          client_name: String(body.client_name || '').trim(),
          client_phone: normalizePhone(body.client_phone || ''),
          consultation_type: String(body.consultation_type || 'Advisory'),
          topic: String(body.topic || '').trim(),
          scheduled_for: String(body.scheduled_for || ''),
          ops_notes: String(body.ops_notes || body.notes || ''),
          status: 'SCHEDULED',
          created_by_id: curStaff.id,
          created_by_name: curStaff.name,
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.scheduledAppointments.push(newAptLoc);
        saveDb(db);
        return jsonResp(201, { appointment: newAptLoc });
      }
      var mAptPutLoc = pathOnly.match(/^\/api\/staff\/appointments\/(\d+)$/);
      if (mAptPutLoc && method === 'PUT') {
        if (normalizeDeptKey(sRoleNow) !== 'manager' && !isMdOrAdminRole(sRoleNow)) {
          return jsonResp(403, { error: 'Only Manager or MD & Board can modify or confirm scheduled appointments.' });
        }
        var aptRowLoc = (db.scheduledAppointments || []).find(function (a) { return Number(a.id) === Number(mAptPutLoc[1]); });
        if (!aptRowLoc) return jsonResp(404, { error: 'Appointment not found.' });
        if (body.scheduled_for) aptRowLoc.scheduled_for = String(body.scheduled_for);
        aptRowLoc.status = String(body.status || 'CONFIRMED').toUpperCase();
        if (body.topic !== undefined) aptRowLoc.topic = String(body.topic);
        aptRowLoc.manager_notes = String(body.manager_notes || '');
        aptRowLoc.confirmed_by_id = curStaff.id;
        aptRowLoc.confirmed_by_name = curStaff.name;
        aptRowLoc.confirmed_at = aptRowLoc.status === 'CONFIRMED' ? nowISO() : (aptRowLoc.confirmed_at || '');
        aptRowLoc.manager_edited_by = curStaff.name;
        aptRowLoc.manager_edited_at = nowISO();
        aptRowLoc.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { appointment: aptRowLoc });
      }
      if (pathOnly === '/api/staff/internal-expenses' && method === 'POST') {
        var ieDeptLoc = normalizeDeptKey(sRoleNow);
        if (ieDeptLoc !== 'finance' && ieDeptLoc !== 'manager' && !isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Access denied.' });
        var ieAmtLoc = Math.round(Number(body.amount || 0));
        var ieCurrLoc = String(body.currency || 'UGX').toUpperCase();
        if (!ieAmtLoc || ieAmtLoc <= 0) return jsonResp(400, { error: 'Positive amount is required.' });
        var limMgrExp = Number((db.opsLimits && db.opsLimits.manager_expense_limit) || 1000000);
        var needMdLoc = ieCurrLoc !== 'UGX' || ieAmtLoc > limMgrExp;
        var ieScopeLoc = String(body.accounting_scope || body.account_scope || 'DEPARTMENT').toUpperCase();
        var ieDeptNmLoc = String(body.department_name || body.department || '');
        var ieDateLoc = String(body.expense_date || body.tx_date || todayISO());
        var expRowLoc = {
          id: nextId(db),
          expense_code: 'EXP-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4),
          category: String(body.category || 'Allowance'),
          accounting_scope: ieScopeLoc,
          department: ieDeptNmLoc || 'operations',
          department_name: ieDeptNmLoc,
          staff_id: body.staff_id || null,
          staff_code: String(body.staff_code || ''),
          staff_name: String(body.staff_name || ''),
          amount: ieAmtLoc,
          currency: ieCurrLoc,
          expense_date: ieDateLoc,
          reason: String(body.reason || '').trim(),
          creator_id: curStaff.id,
          creator_name: curStaff.name,
          created_by_id: curStaff.id,
          created_by_name: curStaff.name,
          requires_md_approval: needMdLoc ? 1 : 0,
          status: needMdLoc ? 'PENDING_MD_APPROVAL' : 'PENDING_MANAGER',
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.internalExpenses.unshift(expRowLoc);
        saveDb(db);
        return jsonResp(201, { expense: expRowLoc });
      }
      var mExpAppLoc = pathOnly.match(/^\/api\/staff\/internal-expenses\/(\d+)\/approve$/);
      if (mExpAppLoc && method === 'POST') {
        var eDeptLoc = normalizeDeptKey(sRoleNow);
        var eIsMdLoc = isMdOrAdminRole(sRoleNow);
        if (eDeptLoc !== 'manager' && !eIsMdLoc) return jsonResp(403, { error: 'Only Manager or MD & Board can approve internal expenses.' });
        var expRecLoc = (db.internalExpenses || []).find(function (x) { return Number(x.id) === Number(mExpAppLoc[1]); });
        if (!expRecLoc) return jsonResp(404, { error: 'Internal expense not found.' });
        if ((Number(expRecLoc.requires_md_approval) === 1 || String(expRecLoc.currency || 'UGX').toUpperCase() !== 'UGX') && !eIsMdLoc) {
          return jsonResp(403, { error: 'Value exceeds Manager approval limit (or uses foreign currency) — MD / Board must approve first.' });
        }
        var expDecLoc = String(body.decision || 'approve').toLowerCase();
        expRecLoc.status = expDecLoc === 'reject' ? 'REJECTED' : 'APPROVED';
        expRecLoc.approver_id = curStaff.id;
        expRecLoc.approver_name = curStaff.name;
        expRecLoc.decision_reason = String(body.reason || body.notes || '');
        expRecLoc.approved_at = nowISO();
        expRecLoc.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { expense: expRecLoc });
      }
      var mExpPostLoc = pathOnly.match(/^\/api\/staff\/internal-expenses\/(\d+)\/post$/);
      if (mExpPostLoc && method === 'POST') {
        var epDeptLoc = normalizeDeptKey(sRoleNow);
        if (epDeptLoc !== 'finance' && !isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Only Finance or MD & Board can post internal expenses.' });
        var expPostRecLoc = (db.internalExpenses || []).find(function (x) { return Number(x.id) === Number(mExpPostLoc[1]); });
        if (!expPostRecLoc) return jsonResp(404, { error: 'Internal expense not found.' });
        if (expPostRecLoc.status !== 'APPROVED') return jsonResp(409, { error: 'Must be approved before posting.' });
        expPostRecLoc.status = 'POSTED';
        expPostRecLoc.posted_at = nowISO();
        expPostRecLoc.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { expense: expPostRecLoc });
      }
      if (pathOnly === '/api/staff/tasks' && method === 'POST') {
        if (normalizeDeptKey(sRoleNow) !== 'manager' && !isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Manager or MD & Board only.' });
        var tDetLoc = String(body.details || body.description || '').trim();
        var tDeptLoc = String(body.assigned_department || body.department || 'operations').toLowerCase();
        var tAsnIdLoc = body.assigned_to_id || body.assigned_staff_id || null;
        var tAsnNmLoc = String(body.assigned_to_name || body.assigned_staff_name || 'Department Team');
        var tskLoc = {
          id: nextId(db),
          task_code: 'TSK-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4),
          title: String(body.title || '').trim(),
          description: tDetLoc,
          details: tDetLoc,
          department: tDeptLoc,
          assigned_department: tDeptLoc,
          assigned_staff_id: tAsnIdLoc,
          assigned_staff_name: tAsnNmLoc,
          assigned_to_id: tAsnIdLoc,
          assigned_to_name: tAsnNmLoc,
          priority: String(body.priority || 'NORMAL').toUpperCase(),
          due_date: String(body.due_date || ''),
          status: 'OPEN',
          assigned_by_id: curStaff.id,
          assigned_by_name: curStaff.name,
          created_by_id: curStaff.id,
          created_by_name: curStaff.name,
          created_at: nowISO(),
          updated_at: nowISO()
        };
        db.staffTasks.unshift(tskLoc);
        saveDb(db);
        return jsonResp(201, { task: tskLoc });
      }
      var mTskLoc = pathOnly.match(/^\/api\/staff\/tasks\/(\d+)$/);
      if (mTskLoc && method === 'PUT') {
        var tskRowLoc = (db.staffTasks || []).find(function (t) { return Number(t.id) === Number(mTskLoc[1]); });
        if (!tskRowLoc) return jsonResp(404, { error: 'Task not found.' });
        tskRowLoc.status = String(body.status || 'IN_PROGRESS').toUpperCase();
        if (body.follow_up_notes !== undefined) tskRowLoc.follow_up_notes = String(body.follow_up_notes || '');
        tskRowLoc.updated_at = nowISO();
        saveDb(db);
        return jsonResp(200, { task: tskRowLoc });
      }
      if (pathOnly === '/api/staff/limits' && method === 'PUT') {
        if (!isMdOrAdminRole(sRoleNow)) return jsonResp(403, { error: 'Only MD & Board / Admin can adjust governance limits.' });
        db.opsLimits = {
          finance_simple_tx_limit: Math.max(0, Math.round(Number(body.finance_simple_tx_limit || 1000000))),
          manager_expense_limit: Math.max(0, Math.round(Number(body.manager_expense_limit || 1000000)))
        };
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      return jsonResp(200, { success: true });
    }

    var sRoleLow = String(aSess.role || '').toLowerCase();
    var isTechMarket = sRoleLow === 'tech_market';
    var isOpsOrMgrOverview = (sRoleLow === 'operations' || sRoleLow === 'manager') && (pathOnly === '/api/admin/overview' || pathOnly.indexOf('/api/admin/requests') === 0);
    var techAllowedAdminPaths =
      pathOnly === '/api/admin/me' ||
      pathOnly === '/api/admin/overview' ||
      pathOnly === '/api/admin/settings' ||
      pathOnly === '/api/admin/upload' ||
      pathOnly === '/api/admin/pwa/broadcast' ||
      pathOnly.indexOf('/api/admin/hero-slides') === 0 ||
      pathOnly.indexOf('/api/admin/testimonials') === 0 ||
      pathOnly.indexOf('/api/admin/plans') === 0 ||
      pathOnly.indexOf('/api/admin/public-cycles') === 0 ||
      pathOnly.indexOf('/api/admin/updates') === 0;
    if (!isMdOrAdminRole(aSess.role) && !(isTechMarket && techAllowedAdminPaths) && !isOpsOrMgrOverview) {
      return jsonResp(403, { error: 'Administrator / MD & Board or authorized department role required for this route.' });
    }

    if (pathOnly === '/api/admin/me' && method === 'GET') {
      var curAdm = db.admins.find(function (a) { return a.id === aSess.user_id; });
      return jsonResp(200, { admin: curAdm ? { id: curAdm.id, email: curAdm.email, name: curAdm.name, role: curAdm.role || 'admin', approval_limit: curAdm.approval_limit || 0, staff_code: curAdm.staff_code || '' } : null });
    }

    if (pathOnly === '/api/admin/admins' && method === 'GET') {
      return jsonResp(200, {
        admins: (db.admins || []).map(function (a) {
          return {
            id: a.id,
            email: a.email,
            name: a.name,
            role: a.role || 'admin',
            approval_limit: a.approval_limit || 0,
            is_active: a.is_active === 0 ? 0 : 1,
            phone: a.phone || '',
            staff_code: a.staff_code || '',
            created_at: a.created_at || todayISO()
          };
        })
      });
    }

    if (pathOnly === '/api/admin/admins' && method === 'POST') {
      var newAdmEmail = String(body.email || '').trim().toLowerCase();
      var newAdmName = String(body.name || 'SHIMOGY Administrator').trim();
      var newAdmRole = String(body.role || 'admin').trim().toLowerCase();
      if (!['admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market'].includes(newAdmRole)) newAdmRole = 'admin';
      var newAdmPass = String(body.password || '');
      if (!newAdmEmail || newAdmEmail.indexOf('@') === -1) {
        return jsonResp(400, { error: 'Valid administrator email is required.' });
      }
      if (newAdmPass && newAdmPass.length < 8) {
        return jsonResp(400, { error: 'Administrator password must be at least 8 characters.' });
      }
      if (db.admins.some(function (a) { return a.email.toLowerCase() === newAdmEmail; })) {
        return jsonResp(409, { error: 'An administrator with that email already exists.' });
      }
      var createdAdm = {
        id: nextId(db),
        email: newAdmEmail,
        name: newAdmName,
        role: newAdmRole,
        approval_limit: Math.max(0, Math.round(Number(body.approval_limit || 0) || 0)),
        is_active: 1,
        phone: String(body.phone || '').trim(),
        staff_code: 'STF-' + newAdmRole.slice(0, 3).toUpperCase() + '-' + randomHex(2).toUpperCase(),
        passHash: newAdmPass ? hashLocalPassword(newAdmPass) : hashLocalPassword(randomHex(8)),
        created_at: nowISO()
      };
      db.admins.push(createdAdm);
      saveDb(db);
      return jsonResp(201, { id: createdAdm.id, email: createdAdm.email, name: createdAdm.name, role: createdAdm.role, staff_code: createdAdm.staff_code });
    }

    var mAdmRstLoc = pathOnly.match(/^\/api\/admin\/admins\/(\d+)\/(reset-password|issue-reset-code)$/);
    if (mAdmRstLoc && method === 'POST') {
      var rstIdLoc = Number(mAdmRstLoc[1]);
      var targetAdmRst = db.admins.find(function (a) { return a.id === rstIdLoc; });
      if (!targetAdmRst) return jsonResp(404, { error: 'Administrator or staff account not found.' });
      if (mAdmRstLoc[2] === 'reset-password') {
        var rstNewPass = String(body.newPassword || body.password || '');
        if (rstNewPass.length < 8) return jsonResp(400, { error: 'Staff/Admin password must be at least 8 characters.' });
        targetAdmRst.passHash = hashLocalPassword(rstNewPass);
        delete targetAdmRst.pass;
        revokeOtherSessions(db, targetAdmRst.role || 'admin', targetAdmRst.id, '');
        saveDb(db);
        return jsonResp(200, { success: true, message: 'Password updated for ' + targetAdmRst.email + '.' });
      }
      var admOtp = String(Math.floor(100000 + Math.random() * 900000));
      var admExp = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.passwordResetTokens = db.passwordResetTokens || [];
      db.passwordResetTokens.unshift({
        id: nextId(db),
        account_type: 'admin',
        user_id: targetAdmRst.id,
        identifier: targetAdmRst.email,
        code_hash: sha256Hex('shimogy-reset:admin:' + targetAdmRst.id + ':' + admOtp),
        delivery_channel: 'DESK',
        issued_by: aSess.identifier || 'Admin',
        attempts: 0,
        expires_at: admExp,
        used_at: '',
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(200, {
        success: true,
        resetCode: admOtp,
        expiresAt: admExp,
        deliveryChannel: 'DESK',
        message: '6-digit recovery code generated (valid 15 minutes).'
      });
    }

    var mAdmEdit = pathOnly.match(/^\/api\/admin\/admins\/(\d+)$/);
    if (mAdmEdit && method === 'PUT') {
      var editTargetId = Number(mAdmEdit[1]);
      var rowEdit = db.admins.find(function (a) { return a.id === editTargetId; });
      if (!rowEdit) return jsonResp(404, { error: 'Administrator or staff account not found.' });
      var nxtEm = body.email !== undefined ? String(body.email || '').trim().toLowerCase() : rowEdit.email;
      var nxtRl = body.role !== undefined ? String(body.role || '').trim().toLowerCase() : (rowEdit.role || 'admin');
      var nxtAc = body.is_active !== undefined ? (Number(body.is_active) === 0 || body.is_active === false ? 0 : 1) : Number(rowEdit.is_active === 0 ? 0 : 1);
      if (!nxtEm || nxtEm.indexOf('@') === -1) return jsonResp(400, { error: 'Valid email address is required.' });
      if (editTargetId === aSess.user_id && nxtAc === 0) return jsonResp(400, { error: 'You cannot suspend your own signed-in account.' });
      if (editTargetId === aSess.user_id && !isMdOrAdminRole(nxtRl)) return jsonResp(400, { error: 'You cannot downgrade your own MD / Admin role.' });
      if (db.admins.some(function (a) { return a.id !== editTargetId && a.email.toLowerCase() === nxtEm; })) {
        return jsonResp(409, { error: 'Another staff or admin account already uses that email.' });
      }
      rowEdit.email = nxtEm;
      if (body.name) rowEdit.name = String(body.name).trim();
      if (['admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market'].includes(nxtRl)) rowEdit.role = nxtRl;
      if (body.approval_limit !== undefined) rowEdit.approval_limit = Math.max(0, Math.round(Number(body.approval_limit) || 0));
      rowEdit.is_active = nxtAc;
      if (body.phone !== undefined) rowEdit.phone = String(body.phone || '').trim();
      if (body.password && String(body.password).length >= 8) {
        rowEdit.passHash = hashLocalPassword(String(body.password));
      }
      saveDb(db);
      return jsonResp(200, { success: true, admin: { id: rowEdit.id, email: rowEdit.email, name: rowEdit.name, role: rowEdit.role, is_active: rowEdit.is_active } });
    }

    var mAdmDel = pathOnly.match(/^\/api\/admin\/admins\/(\d+)$/);
    if (mAdmDel && method === 'DELETE') {
      var targetAdmId = Number(mAdmDel[1]);
      if (targetAdmId === aSess.user_id) {
        return jsonResp(400, { error: 'You cannot delete the currently signed-in administrator account.' });
      }
      var targetRowDel = db.admins.find(function (a) { return a.id === targetAdmId; });
      if (!targetRowDel) return jsonResp(404, { error: 'Administrator or staff account not found.' });
      var activeAdminsList = (db.admins || []).filter(function (a) { return isMdOrAdminRole(a.role) && Number(a.is_active === 0 ? 0 : 1) === 1; });
      if (isMdOrAdminRole(targetRowDel.role) && Number(targetRowDel.is_active === 0 ? 0 : 1) === 1 && activeAdminsList.length <= 1) {
        return jsonResp(400, { error: 'At least one active administrator account must remain active.' });
      }
      db.admins = db.admins.filter(function (a) { return a.id !== targetAdmId; });
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    if (pathOnly === '/api/admin/change-password' && method === 'POST') {
      var editAdm = db.admins.find(function (a) { return a.id === aSess.user_id; });
      if (!editAdm) return jsonResp(404, { error: 'Administrator not found.' });
      if (body.currentPassword && !verifyLocalPassword(String(body.currentPassword), editAdm.passHash || '')) {
        return jsonResp(400, { error: 'Current password is incorrect.' });
      }
      if (body.newEmail) editAdm.email = String(body.newEmail).trim().toLowerCase();
      if (body.newPassword) {
        if (String(body.newPassword).length < 8) return jsonResp(400, { error: 'New password must be at least 8 characters.' });
        editAdm.passHash = hashLocalPassword(String(body.newPassword));
        delete editAdm.pass;
      }
      Object.keys(db.sessions || {}).forEach(function (tok) {
        var s = db.sessions[tok];
        if (s && Number(s.user_id) === Number(editAdm.id) && s.role !== 'member' && tok !== aSess.token) delete db.sessions[tok];
      });
      saveDb(db);
      return jsonResp(200, { success: true, email: editAdm.email });
    }

    if (pathOnly === '/api/admin/export-supabase' && method === 'GET') {
      var esc = function (v) { return "'" + String(v === undefined || v === null ? '' : v).replace(/'/g, "''") + "'"; };
      var sqlOut = ['-- SHIMOGY Offline/Browser Supabase SQL Export', 'BEGIN;'];
      Object.keys(db.settings || {}).forEach(function (k) {
        sqlOut.push('INSERT INTO public.site_settings (key, value) VALUES (' + esc(k) + ', ' + esc(db.settings[k]) + ') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;');
      });
      sqlOut.push('COMMIT;');
      return jsonResp(200, { mode: 'standalone', sql: sqlOut.join('\n') });
    }

    if (pathOnly === '/api/admin/overview' && method === 'GET') {
      var ovDept = normalizeDeptKey(aSess.role || '');
      if (ovDept === 'finance') {
        return jsonResp(403, { error: 'Access denied: Finance Officers operate in execution and ledger workspaces.' });
      }
      var isOvMd = ovDept === 'md_board';
      var isOvTech = ovDept === 'tech_market';
      var isOvOpsMgr = ovDept === 'operations' || ovDept === 'manager';
      var filteredSettingsLoc = {};
      var blockedTechKeysLoc = {
        company_name: 1, short_name: 1, slogan: 1, registration_info: 1,
        phone_primary: 1, phone_secondary: 1, whatsapp_number: 1, email: 1,
        address: 1, working_hours: 1, social_facebook: 1, social_tiktok: 1,
        social_youtube: 1, social_instagram: 1, logo_url: 1
      };
      Object.keys(db.settings || {}).forEach(function (k) {
        if (isOvTech && !isOvMd && blockedTechKeysLoc[k]) return;
        filteredSettingsLoc[k] = db.settings[k];
      });
      return jsonResp(200, {
        databaseMode: 'standalone',
        settings: filteredSettingsLoc,
        members: isOvMd ? db.members.map(sanitizeMember) : [],
        investments: isOvMd ? db.investments : [],
        savings: isOvMd ? db.savings : [],
        loans: isOvMd ? db.loans : [],
        memberCycles: isOvMd ? db.memberCycles : [],
        plans: (isOvMd || isOvTech || isOvOpsMgr) ? db.plans : [],
        publicCycles: (isOvMd || isOvTech || isOvOpsMgr) ? db.publicCycles : [],
        updates: (isOvMd || isOvTech) ? db.updates : [],
        heroSlides: (isOvMd || isOvTech) ? db.heroSlides : [],
        testimonials: (isOvMd || isOvTech) ? db.testimonials : [],
        requests: (isOvMd || isOvOpsMgr) ? db.requests : [],
        deletionRequests: isOvMd ? db.deletionRequests : [],
        cycleExitRequests: isOvMd ? (db.cycleExitRequests || []) : [],
        passwordChanges: isOvMd ? (db.passwordChanges || []).slice(0, 100) : []
      });
    }

    if (pathOnly === '/api/admin/settings' && method === 'PUT') {
      var TECH_CMS_ONLY_KEYS_LOC = {
        about_mission: 1, about_vision: 1, about_story: 1, stats_members: 1,
        stats_capital: 1, stats_years: 1, stats_hours: 1, risk_disclosure: 1,
        age_consent_policy: 1, quick_updates_ticker: 1
      };
      var isTechPutLoc = normalizeDeptKey(aSess.role || '') === 'tech_market';
      if (isTechPutLoc && Object.keys(body).some(function (k) { return ALLOWED_SETTING_KEYS[k] && !TECH_CMS_ONLY_KEYS_LOC[k]; })) {
        return jsonResp(403, { error: 'Company contact details and social links can only be modified by MD / Admin.' });
      }
      Object.keys(body).forEach(function (k) {
        if (isTechPutLoc ? !TECH_CMS_ONLY_KEYS_LOC[k] : !ALLOWED_SETTING_KEYS[k]) return;
        var valStr = String(body[k] === undefined || body[k] === null ? '' : body[k]);
        if (k === 'logo_url') {
          db.settings[k] = sanitizeUrl(valStr, 'assets/shimogy/shimogy_app_logo.jpg', true);
        } else if (k.indexOf('social_') === 0) {
          db.settings[k] = sanitizeUrl(valStr, '', false);
        } else if (k === 'quick_updates_ticker') {
          db.settings[k] = valStr.trim().slice(0, 1000);
        } else {
          db.settings[k] = valStr;
        }
      });
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    if (pathOnly === '/api/admin/upload' && method === 'POST') {
      if (!body.dataUrl || typeof body.dataUrl !== 'string') {
        return jsonResp(400, { error: 'Valid image file is required.' });
      }
      var safeUpload = sanitizeUrl(body.dataUrl, '', true);
      var mB64 = safeUpload.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
      var bBytes = mB64 ? Math.ceil((mB64[2].replace(/\s+/g, '').length * 3) / 4) : 0;
      if (!safeUpload || !mB64 || bBytes > 3 * 1024 * 1024) {
        return jsonResp(400, { error: 'Only PNG, JPEG, WEBP, or GIF images up to 3 MB are supported.' });
      }
      return jsonResp(200, { id: Date.now(), url: safeUpload });
    }

    // Hero Slides CRUD
    if (pathOnly === '/api/admin/hero-slides' && method === 'POST') {
      var hid = nextId(db);
      db.heroSlides.push({
        id: hid,
        badge_text: String(body.badge_text || ''),
        title: String(body.title || ''),
        subtitle: String(body.subtitle || ''),
        cta_text: String(body.cta_text || 'Explore Plans'),
        cta_link: sanitizeUrl(String(body.cta_link || 'investments.html'), 'investments.html', false),
        image_url: sanitizeUrl(String(body.image_url || 'assets/shimogy/partnership_65dac3a6.jpg'), 'assets/shimogy/partnership_65dac3a6.jpg', true),
        image_alt: String(body.image_alt || body.title || ''),
        sort_order: Number(body.sort_order || 1),
        is_active: 1
      });
      saveDb(db);
      return jsonResp(201, { id: hid });
    }

    var mHero = pathOnly.match(/^\/api\/admin\/hero-slides\/(\d+)$/);
    if (mHero) {
      var hId = Number(mHero[1]);
      if (method === 'PUT') {
        var hItem = db.heroSlides.find(function (x) { return x.id === hId; });
        if (hItem) {
          hItem.badge_text = String(body.badge_text !== undefined ? body.badge_text : hItem.badge_text);
          hItem.title = String(body.title !== undefined ? body.title : hItem.title);
          hItem.subtitle = String(body.subtitle !== undefined ? body.subtitle : hItem.subtitle);
          hItem.cta_text = String(body.cta_text !== undefined ? body.cta_text : hItem.cta_text);
          hItem.cta_link = sanitizeUrl(String(body.cta_link !== undefined ? body.cta_link : hItem.cta_link), 'investments.html', false);
          hItem.image_url = sanitizeUrl(String(body.image_url !== undefined ? body.image_url : hItem.image_url), 'assets/shimogy/partnership_65dac3a6.jpg', true);
          hItem.image_alt = String(body.image_alt !== undefined ? body.image_alt : hItem.image_alt);
          hItem.sort_order = Number(body.sort_order !== undefined ? body.sort_order : hItem.sort_order);
        }
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.heroSlides = db.heroSlides.filter(function (x) { return x.id !== hId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    // Testimonials CRUD
    if (pathOnly === '/api/admin/testimonials' && method === 'POST') {
      var tid = nextId(db);
      db.testimonials.push({
        id: tid,
        client_name: String(body.client_name || ''),
        role: String(body.role || 'Verified Client'),
        location: String(body.location || 'Kampala, Uganda'),
        quote: String(body.quote || ''),
        photo_url: sanitizeUrl(String(body.photo_url || 'assets/shimogy/josephine_a1a0850e.jpg'), 'assets/shimogy/josephine_a1a0850e.jpg', true),
        photo_alt: String(body.photo_alt || ''),
        sort_order: Number(body.sort_order || 1),
        is_active: 1
      });
      saveDb(db);
      return jsonResp(201, { id: tid });
    }

    var mTest = pathOnly.match(/^\/api\/admin\/testimonials\/(\d+)$/);
    if (mTest) {
      var tId = Number(mTest[1]);
      if (method === 'PUT') {
        var tItem = db.testimonials.find(function (x) { return x.id === tId; });
        if (tItem) {
          tItem.client_name = String(body.client_name !== undefined ? body.client_name : tItem.client_name);
          tItem.role = String(body.role !== undefined ? body.role : tItem.role);
          tItem.location = String(body.location !== undefined ? body.location : tItem.location);
          tItem.quote = String(body.quote !== undefined ? body.quote : tItem.quote);
          tItem.photo_url = sanitizeUrl(String(body.photo_url !== undefined ? body.photo_url : tItem.photo_url), 'assets/shimogy/josephine_a1a0850e.jpg', true);
          tItem.photo_alt = String(body.photo_alt !== undefined ? body.photo_alt : tItem.photo_alt);
          tItem.sort_order = Number(body.sort_order !== undefined ? body.sort_order : tItem.sort_order);
        }
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.testimonials = db.testimonials.filter(function (x) { return x.id !== tId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    // Plans CRUD
    if (pathOnly === '/api/admin/plans' && method === 'POST') {
      var pid = nextId(db);
      db.plans.push({
        id: pid,
        name: String(body.name || ''),
        price: Number(body.price || 0),
        expected_return: Number(body.expected_return || 0),
        duration: String(body.duration || '30 Days'),
        risk: String(body.risk || 'Low'),
        risk_level: body.risk === 'High' ? 3 : body.risk === 'Medium' ? 2 : 1,
        description: String(body.description || ''),
        image_url: sanitizeUrl(String(body.image_url || 'assets/shimogy/graph_ddbd7244.jpg'), 'assets/shimogy/graph_ddbd7244.jpg', true),
        image_alt: String(body.image_alt || body.name || ''),
        slots_left: Number(body.slots_left || 0),
        status: String(body.status || 'available'),
        badge: String(body.badge || '')
      });
      saveDb(db);
      return jsonResp(201, { id: pid });
    }

    var mPlan = pathOnly.match(/^\/api\/admin\/plans\/(\d+)$/);
    if (mPlan) {
      var pId = Number(mPlan[1]);
      if (method === 'PUT') {
        var pItem = db.plans.find(function (x) { return x.id === pId; });
        if (pItem) {
          pItem.name = String(body.name !== undefined ? body.name : pItem.name);
          pItem.price = Math.max(0, Number(body.price !== undefined ? body.price : pItem.price));
          pItem.expected_return = Math.max(0, Number(body.expected_return !== undefined ? body.expected_return : pItem.expected_return));
          pItem.duration = String(body.duration !== undefined ? body.duration : pItem.duration);
          pItem.risk = String(body.risk !== undefined ? body.risk : pItem.risk);
          pItem.risk_level = pItem.risk === 'High' ? 3 : pItem.risk === 'Medium' ? 2 : 1;
          pItem.description = String(body.description !== undefined ? body.description : pItem.description);
          pItem.image_url = sanitizeUrl(String(body.image_url !== undefined ? body.image_url : pItem.image_url), 'assets/shimogy/graph_ddbd7244.jpg', true);
          pItem.image_alt = String(body.image_alt !== undefined ? body.image_alt : pItem.image_alt);
          pItem.slots_left = Math.max(0, Number(body.slots_left !== undefined ? body.slots_left : pItem.slots_left));
          pItem.status = String(body.status !== undefined ? body.status : pItem.status);
          pItem.badge = String(body.badge !== undefined ? body.badge : pItem.badge);
        }
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.plans = db.plans.filter(function (x) { return x.id !== pId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    // Public Cycles CRUD
    if (pathOnly === '/api/admin/public-cycles' && method === 'POST') {
      var cid = nextId(db);
      db.publicCycles.push({
        id: cid,
        name: String(body.name || ''),
        contribution: Number(body.contribution || 0),
        payout_duration: String(body.payout_duration || 'Monthly'),
        description: String(body.description || ''),
        image_url: sanitizeUrl(String(body.image_url || 'assets/shimogy/partnership_65dac3a6.jpg'), 'assets/shimogy/partnership_65dac3a6.jpg', true),
        image_alt: String(body.image_alt || body.name || ''),
        status: 'Active'
      });
      saveDb(db);
      return jsonResp(201, { id: cid });
    }

    var mCycle = pathOnly.match(/^\/api\/admin\/public-cycles\/(\d+)$/);
    if (mCycle) {
      var cId = Number(mCycle[1]);
      if (method === 'PUT') {
        var cItem = db.publicCycles.find(function (x) { return x.id === cId; });
        if (cItem) {
          cItem.name = String(body.name !== undefined ? body.name : cItem.name);
          cItem.contribution = Math.max(0, Number(body.contribution !== undefined ? body.contribution : cItem.contribution));
          cItem.payout_duration = String(body.payout_duration !== undefined ? body.payout_duration : cItem.payout_duration);
          cItem.description = String(body.description !== undefined ? body.description : cItem.description);
          cItem.image_url = sanitizeUrl(String(body.image_url !== undefined ? body.image_url : cItem.image_url), 'assets/shimogy/partnership_65dac3a6.jpg', true);
          cItem.image_alt = String(body.image_alt !== undefined ? body.image_alt : cItem.image_alt);
          cItem.status = 'Active';
        }
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.publicCycles = db.publicCycles.filter(function (x) { return x.id !== cId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    // Updates CRUD
    if (pathOnly === '/api/admin/updates' && method === 'POST') {
      var uid = nextId(db);
      db.updates.unshift({
        id: uid,
        title: String(body.title || ''),
        category: String(body.category || 'news'),
        excerpt: String(body.excerpt || ''),
        detail: String(body.detail || ''),
        image_url: sanitizeUrl(String(body.image_url || 'assets/shimogy/graph_ddbd7244.jpg'), 'assets/shimogy/graph_ddbd7244.jpg', true),
        image_alt: String(body.image_alt || body.title || ''),
        published_date: String(body.published_date || todayISO()),
        status: 'published'
      });
      saveDb(db);
      return jsonResp(201, { id: uid });
    }

    var mUpd = pathOnly.match(/^\/api\/admin\/updates\/(\d+)$/);
    if (mUpd && method === 'DELETE') {
      var uId = Number(mUpd[1]);
      db.updates = db.updates.filter(function (x) { return x.id !== uId; });
      saveDb(db);
      return jsonResp(200, { success: true });
    }

    // Clients
    var mFind = pathOnly.match(/^\/api\/admin\/member\/(.+)$/);
    if (mFind && method === 'GET') {
      var rawLookup = decodeURIComponent(mFind[1]).trim();
      var lookupNorm = normalizePhone(rawLookup);
      var fm = rawLookup.indexOf('@') !== -1
        ? db.members.find(function (x) { return String(x.email || '').trim().toLowerCase() === rawLookup.toLowerCase(); })
        : db.members.find(function (x) { return normalizePhone(x.phone) === lookupNorm || x.phone === rawLookup; });
      if (!fm) return jsonResp(404, { error: 'Client not found.' });
      return jsonResp(200, {
        member: Object.assign(sanitizeMember(fm), {
          investments: db.investments.filter(function (i) { return belongsToMemberRow(i, fm); }),
          savings: db.savings.filter(function (s) { return belongsToMemberRow(s, fm); }),
          loans: db.loans.filter(function (l) { return belongsToMemberRow(l, fm); }),
          cycles: db.memberCycles.filter(function (c) { return belongsToMemberRow(c, fm); }),
          password_changes: (db.passwordChanges || []).filter(function (p) { return p.member_id === fm.id || p.member_phone === fm.phone; }).slice(0, 25)
        })
      });
    }

    if (pathOnly === '/api/admin/members' && method === 'POST') {
      var mp = normalizePhone(body.phone || '');
      var me = String(body.email || '').trim().toLowerCase();
      if (db.members.some(function (x) { return normalizePhone(x.phone) === mp; })) {
        return jsonResp(409, { error: 'A client with that phone number already exists.' });
      }
      if (me && db.members.some(function (x) { return String(x.email || '').trim().toLowerCase() === me; })) {
        return jsonResp(409, { error: 'Another client already uses that email address.' });
      }
      var newMid = nextId(db);
      var createTs = nowISO();
      var memObj = {
        id: newMid,
        name: String(body.name || '').trim(),
        phone: mp,
        email: me,
        group_name: String(body.group_name || '').trim(),
        balance: Math.max(0, Number(body.balance || 0)),
        total_invested: Math.max(0, Number(body.total_invested || 0)),
        status: 'active',
        passHash: hashLocalPassword(String(body.password || randomHex(6))),
        password_updated_at: createTs,
        password_changed_by: 'Admin'
      };
      db.members.unshift(memObj);
      db.passwordChanges.unshift({
        id: nextId(db),
        member_id: newMid,
        member_name: memObj.name,
        member_phone: mp,
        member_email: me,
        changed_by: 'Admin',
        change_source: 'admin_create',
        change_note: 'Admin assigned initial client portal password.',
        changed_at: createTs
      });
      if (body.investment && body.investment.plan_name) {
        var iDur = String(body.investment.duration || '60 Days');
        db.investments.unshift(Object.assign({
          id: nextId(db),
          member_id: newMid,
          member_phone: mp,
          member_name: memObj.name,
          status: 'active',
          created_at: nowISO(),
          returns_date: computeReturnsDate(todayISO(), iDur, body.investment.returns_date)
        }, body.investment));
      }
      if (body.savings && body.savings.account_type) {
        var sType = String(body.savings.account_type);
        db.savings.unshift(Object.assign({
          id: nextId(db),
          member_id: newMid,
          member_phone: mp,
          member_name: memObj.name,
          open_date: todayISO(),
          created_at: nowISO()
        }, body.savings, { status: normalizeSavingsStatus(sType, body.savings.status) }));
      }
      if (body.loan && body.loan.amount) {
        var lDur = String(body.loan.duration || '30 days');
        db.loans.unshift(Object.assign({
          id: nextId(db),
          member_id: newMid,
          member_phone: mp,
          member_name: memObj.name,
          request_date: todayISO(),
          return_date: computeLoanReturnDate(todayISO(), lDur, body.loan.return_date),
          created_at: nowISO()
        }, body.loan));
      }
      if (body.cycle && body.cycle.cycle_name) {
        var totalCli = Math.max(2, Number(body.cycle.number_of_members || 10));
        db.memberCycles.unshift(Object.assign({
          id: nextId(db),
          member_id: newMid,
          member_phone: mp,
          member_name: memObj.name,
          join_date: todayISO(),
          cycle_number: Math.min(totalCli, Math.max(1, Number(body.cycle.cycle_number || 1))),
          cycle_type: String(body.cycle.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public',
          status: 'active',
          created_at: nowISO()
        }, body.cycle));
      }
      saveDb(db);
      return jsonResp(201, { id: newMid });
    }

    var mMem = pathOnly.match(/^\/api\/admin\/members\/(\d+)$/);
    if (mMem) {
      var memId = Number(mMem[1]);
      if (method === 'PUT') {
        var existingMem = db.members.find(function (x) { return x.id === memId; });
        if (existingMem) {
          var updEmail = String(body.email ?? existingMem.email ?? '').trim().toLowerCase();
          if (updEmail && db.members.some(function (x) { return x.id !== memId && String(x.email || '').trim().toLowerCase() === updEmail; })) {
            return jsonResp(409, { error: 'Another client already uses that email address.' });
          }
          existingMem.name = String(body.name || existingMem.name).trim();
          existingMem.phone = normalizePhone(body.phone || existingMem.phone);
          existingMem.email = updEmail;
          existingMem.group_name = String(body.group_name ?? existingMem.group_name ?? '');
          existingMem.balance = Math.max(0, Number(body.balance ?? existingMem.balance ?? 0));
          existingMem.total_invested = Math.max(0, Number(body.total_invested ?? existingMem.total_invested ?? 0));
          existingMem.status = String(body.status || existingMem.status || 'active');
          if (body.password && String(body.password).trim()) {
            var rstTs = nowISO();
            existingMem.passHash = hashLocalPassword(String(body.password).trim());
            delete existingMem.pass;
            existingMem.password_updated_at = rstTs;
            existingMem.password_changed_by = 'Admin';
            revokeOtherSessions(db, 'member', memId, '');
            db.passwordChanges.unshift({
              id: nextId(db),
              member_id: memId,
              member_name: existingMem.name,
              member_phone: existingMem.phone,
              member_email: existingMem.email,
              changed_by: 'Admin',
              change_source: 'admin_reset',
              change_note: 'Admin reset client portal password.',
              changed_at: rstTs
            });
          }
          db.investments.forEach(function (i) { if (i.member_id === memId) { i.member_phone = existingMem.phone; i.member_name = existingMem.name; } });
          db.savings.forEach(function (s) { if (s.member_id === memId) { s.member_phone = existingMem.phone; s.member_name = existingMem.name; } });
          db.loans.forEach(function (l) { if (l.member_id === memId) { l.member_phone = existingMem.phone; l.member_name = existingMem.name; } });
          db.memberCycles.forEach(function (c) { if (c.member_id === memId) { c.member_phone = existingMem.phone; c.member_name = existingMem.name; } });
          saveDb(db);
        }
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.members = db.members.filter(function (x) { return x.id !== memId; });
        db.investments = db.investments.filter(function (x) { return x.member_id !== memId; });
        db.savings = db.savings.filter(function (x) { return x.member_id !== memId; });
        db.loans = db.loans.filter(function (x) { return x.member_id !== memId; });
        db.memberCycles = db.memberCycles.filter(function (x) { return x.member_id !== memId; });
        db.passwordChanges = (db.passwordChanges || []).filter(function (x) { return x.member_id !== memId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    var mMemRstLoc = pathOnly.match(/^\/api\/admin\/members\/(\d+)\/(reset-password|issue-reset-code)$/);
    if (mMemRstLoc && method === 'POST') {
      var targetMemIdRst = Number(mMemRstLoc[1]);
      var targetMemRst = db.members.find(function (x) { return x.id === targetMemIdRst; });
      if (!targetMemRst) return jsonResp(404, { error: 'Client not found.' });
      if (mMemRstLoc[2] === 'reset-password') {
        var newMemPw = String(body.newPassword || body.password || '').trim();
        if (newMemPw.length < 4) return jsonResp(400, { error: 'Client password must be at least 4 characters.' });
        var rstTime = nowISO();
        targetMemRst.passHash = hashLocalPassword(newMemPw);
        delete targetMemRst.pass;
        targetMemRst.password_updated_at = rstTime;
        targetMemRst.password_changed_by = 'Admin';
        revokeOtherSessions(db, 'member', targetMemIdRst, '');
        db.passwordChanges.unshift({
          id: nextId(db),
          member_id: targetMemIdRst,
          member_name: targetMemRst.name,
          member_phone: targetMemRst.phone,
          member_email: targetMemRst.email || '',
          changed_by: 'Admin',
          change_source: 'admin_reset',
          change_note: String(body.note || 'Admin reset client portal password.').trim(),
          changed_at: rstTime
        });
        db.clientNotifications.unshift({
          id: nextId(db),
          member_id: targetMemIdRst,
          member_phone: targetMemRst.phone,
          notif_type: 'security_alert',
          cycle_name: 'Portal Password Reset',
          title: 'Portal Password Updated',
          message: 'Your SHIMOGY Client Portal password was reset by an Administrator.',
          is_read: 0,
          created_at: rstTime
        });
        saveDb(db);
        return jsonResp(200, { success: true, message: 'Client password reset successfully.' });
      }
      var memOtp = String(Math.floor(100000 + Math.random() * 900000));
      var memExp = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.passwordResetTokens = db.passwordResetTokens || [];
      db.passwordResetTokens.unshift({
        id: nextId(db),
        account_type: 'member',
        user_id: targetMemRst.id,
        identifier: targetMemRst.phone || targetMemRst.email,
        code_hash: sha256Hex('shimogy-reset:member:' + targetMemRst.id + ':' + memOtp),
        delivery_channel: 'DESK',
        issued_by: aSess.identifier || 'Admin',
        attempts: 0,
        expires_at: memExp,
        used_at: '',
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(200, {
        success: true,
        resetCode: memOtp,
        expiresAt: memExp,
        deliveryChannel: 'DESK',
        message: '6-digit recovery code generated for client (valid 15 minutes).'
      });
    }

    if (pathOnly === '/api/admin/investments' && method === 'POST') {
      var imRes = resolveMemberStandalone(db, body.member_phone || body.member_email || body.member_identifier || '', body.member_name);
      if (imRes.isEmail && !imRes.found) return jsonResp(404, { error: 'No client account found matching that email address.' });
      var invDur = String(body.duration || '60 Days');
      db.investments.unshift({
        id: nextId(db),
        member_id: imRes.memberId,
        member_phone: imRes.memberPhone,
        member_name: imRes.memberName,
        plan_name: String(body.plan_name || ''),
        amount: Math.max(0, Number(body.amount || 0)),
        expected_return: Math.max(0, Number(body.expected_return || 0)),
        duration: invDur,
        returns_date: computeReturnsDate(todayISO(), invDur, body.returns_date),
        status: String(body.status || 'active'),
        created_at: nowISO()
      });
      if (imRes.memberRow) imRes.memberRow.total_invested = Number(imRes.memberRow.total_invested || 0) + Math.max(0, Number(body.amount || 0));
      saveDb(db);
      return jsonResp(201, { success: true });
    }

    var mInv = pathOnly.match(/^\/api\/admin\/investments\/(\d+)$/);
    if (mInv) {
      var invId = Number(mInv[1]);
      if (method === 'PUT') {
        var invItem = db.investments.find(function (x) { return x.id === invId; });
        if (invItem) {
          var prevAmt = Number(invItem.amount || 0);
          var nextAmt = Math.max(0, Number(body.amount !== undefined ? body.amount : invItem.amount));
          invItem.plan_name = String(body.plan_name || invItem.plan_name);
          invItem.amount = nextAmt;
          invItem.expected_return = Math.max(0, Number(body.expected_return !== undefined ? body.expected_return : invItem.expected_return));
          invItem.duration = String(body.duration || invItem.duration || '60 Days');
          invItem.returns_date = computeReturnsDate(invItem.created_at || todayISO(), invItem.duration, body.returns_date || invItem.returns_date);
          invItem.status = String(body.status || invItem.status || 'active');
          if (invItem.member_id) {
            var ownerM = db.members.find(function (x) { return x.id === invItem.member_id; });
            if (ownerM) ownerM.total_invested = Math.max(0, Number(ownerM.total_invested || 0) + (nextAmt - prevAmt));
          }
          saveDb(db);
        }
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.investments = db.investments.filter(function (x) { return x.id !== invId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    if (pathOnly === '/api/admin/savings' && method === 'POST') {
      var smRes = resolveMemberStandalone(db, body.member_phone || body.member_email || body.member_identifier || '', body.member_name);
      if (smRes.isEmail && !smRes.found) return jsonResp(404, { error: 'No client account found matching that email address.' });
      var acctType = String(body.account_type || 'Current Account');
      var savBal = Math.max(0, Number(body.balance || 0));
      db.savings.unshift({
        id: nextId(db),
        member_id: smRes.memberId,
        member_phone: smRes.memberPhone,
        member_name: smRes.memberName,
        account_type: acctType,
        balance: savBal,
        open_date: todayISO(),
        status: normalizeSavingsStatus(acctType, body.status),
        created_at: nowISO()
      });
      if (smRes.memberRow) smRes.memberRow.balance = Number(smRes.memberRow.balance || 0) + savBal;
      saveDb(db);
      return jsonResp(201, { success: true });
    }

    var mSav = pathOnly.match(/^\/api\/admin\/savings\/(\d+)$/);
    if (mSav) {
      var sId = Number(mSav[1]);
      if (method === 'PUT') {
        var savItem = db.savings.find(function (x) { return x.id === sId; });
        if (savItem) {
          savItem.account_type = String(body.account_type || savItem.account_type);
          savItem.balance = Math.max(0, Number(body.balance !== undefined ? body.balance : savItem.balance));
          savItem.status = normalizeSavingsStatus(savItem.account_type, body.status !== undefined ? body.status : savItem.status);
          saveDb(db);
        }
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.savings = db.savings.filter(function (x) { return x.id !== sId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    if (pathOnly === '/api/admin/loans' && method === 'POST') {
      var lmRes = resolveMemberStandalone(db, body.member_phone || body.member_email || body.member_identifier || '', body.member_name);
      if (lmRes.isEmail && !lmRes.found) return jsonResp(404, { error: 'No client account found matching that email address.' });
      var lDuration = String(body.duration || '30 days');
      var reqDate = String(body.request_date || todayISO());
      db.loans.unshift({
        id: nextId(db),
        member_id: lmRes.memberId,
        member_phone: lmRes.memberPhone,
        member_name: lmRes.memberName,
        amount: Math.max(0, Number(body.amount || 0)),
        purpose: String(body.purpose || ''),
        duration: lDuration,
        interest_rate: String(body.interest_rate || '10%'),
        status: String(body.status || 'active'),
        request_date: reqDate,
        return_date: computeLoanReturnDate(reqDate, lDuration, body.return_date),
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, { success: true });
    }

    var mLoan = pathOnly.match(/^\/api\/admin\/loans\/(\d+)$/);
    if (mLoan) {
      var lId = Number(mLoan[1]);
      if (method === 'PUT') {
        var lItem = db.loans.find(function (x) { return x.id === lId; });
        if (lItem) {
          if (body.amount !== undefined) lItem.amount = Math.max(0, Number(body.amount));
          if (body.purpose !== undefined) lItem.purpose = String(body.purpose);
          if (body.duration !== undefined) lItem.duration = String(body.duration);
          if (body.interest_rate !== undefined) lItem.interest_rate = String(body.interest_rate);
          if (body.status !== undefined) lItem.status = String(body.status);
          lItem.return_date = computeLoanReturnDate(lItem.request_date || todayISO(), lItem.duration || '30 days', body.return_date || lItem.return_date);
        }
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.loans = db.loans.filter(function (x) { return x.id !== lId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    var mLoanRemind = pathOnly.match(/^\/api\/admin\/loans\/(\d+)\/remind$/);
    if (mLoanRemind && method === 'POST') {
      var rlItem = db.loans.find(function (x) { return x.id === Number(mLoanRemind[1]); });
      if (!rlItem) return jsonResp(404, { error: 'Loan record not found.' });
      var rSt = String(rlItem.status || 'active').toLowerCase();
      if (rSt === 'paid' || rSt === 'settled' || rSt === 'closed') {
        return jsonResp(400, { error: 'This loan is already settled/paid.' });
      }
      var rDt = computeLoanReturnDate(rlItem.request_date || todayISO(), rlItem.duration || '30 days', rlItem.return_date);
      db.clientNotifications.unshift({
        id: nextId(db),
        member_id: rlItem.member_id || null,
        member_phone: rlItem.member_phone || '',
        notif_type: 'loan_reminder',
        cycle_name: 'LOAN:' + rlItem.id + ':' + todayISO() + ':manual',
        title: 'Loan Repayment Reminder',
        message: 'Reminder for your UGX ' + Math.round(Number(rlItem.amount || 0)).toLocaleString('en-US') + ' loan scheduled for repayment on ' + rDt + '.',
        is_read: 0,
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(200, { success: true, pushDelivered: 1 });
    }

    if (pathOnly === '/api/admin/pwa/broadcast' && method === 'POST') {
      var bTitle = String(body.title || '').trim();
      var bMsg = String(body.body !== undefined ? body.body : (body.message || '')).trim();
      var bImg = sanitizeUrl(String(body.image || body.image_url || ''), '', true);
      if (!bTitle || !bMsg) return jsonResp(400, { error: 'Notification title and message are required.' });
      db.updates.unshift({
        id: nextId(db),
        title: bTitle,
        category: 'news',
        excerpt: bMsg.slice(0, 220),
        detail: bMsg,
        image_url: bImg || '/assets/shimogy/graph_ddbd7244.jpg',
        image_alt: bTitle,
        published_date: todayISO(),
        status: 'published'
      });
      saveDb(db);
      return jsonResp(200, { success: true, sent: 1, image: bImg });
    }

    if (pathOnly === '/api/admin/member-cycles' && method === 'POST') {
      var cmRes = resolveMemberStandalone(db, body.member_phone || body.member_email || body.member_identifier || '', body.member_name);
      if (cmRes.isEmail && !cmRes.found) return jsonResp(404, { error: 'No client account found matching that email address.' });
      var totM = Math.max(2, Number(body.number_of_members || 10));
      db.memberCycles.unshift({
        id: nextId(db),
        member_id: cmRes.memberId,
        member_phone: cmRes.memberPhone,
        member_name: cmRes.memberName,
        cycle_name: String(body.cycle_name || ''),
        contribution: Math.max(0, Number(body.contribution || 0)),
        payout_duration: String(body.payout_duration || 'Weekly'),
        number_of_members: totM,
        cycle_number: Math.min(totM, Math.max(1, Number(body.cycle_number || 1))),
        cycle_type: String(body.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public',
        join_date: String(body.join_date || todayISO()),
        status: String(body.status || 'active'),
        created_at: nowISO()
      });
      saveDb(db);
      return jsonResp(201, { success: true });
    }

    var mCyc = pathOnly.match(/^\/api\/admin\/member-cycles\/(\d+)$/);
    if (mCyc) {
      var cycId = Number(mCyc[1]);
      if (method === 'PUT') {
        var cycItem = db.memberCycles.find(function (x) { return x.id === cycId; });
        if (cycItem) {
          var nextTot = Math.max(2, Number(body.number_of_members !== undefined ? body.number_of_members : (cycItem.number_of_members || 10)));
          cycItem.cycle_name = String(body.cycle_name || cycItem.cycle_name);
          cycItem.contribution = Math.max(0, Number(body.contribution !== undefined ? body.contribution : cycItem.contribution));
          cycItem.payout_duration = String(body.payout_duration || cycItem.payout_duration);
          cycItem.number_of_members = nextTot;
          cycItem.cycle_number = Math.min(nextTot, Math.max(1, Number(body.cycle_number !== undefined ? body.cycle_number : (cycItem.cycle_number || 1))));
          cycItem.cycle_type = String(body.cycle_type || cycItem.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public';
          cycItem.status = String(body.status || cycItem.status || 'active');
          saveDb(db);
        }
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.memberCycles = db.memberCycles.filter(function (x) { return x.id !== cycId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    var mReq = pathOnly.match(/^\/api\/admin\/requests\/(\d+)$/);
    if (mReq) {
      var rId = Number(mReq[1]);
      if (method === 'PUT') {
        var rItem = db.requests.find(function (x) { return x.id === rId; });
        if (rItem) rItem.status = String(body.status || 'reviewed');
        saveDb(db);
        return jsonResp(200, { success: true });
      }
      if (method === 'DELETE') {
        db.requests = db.requests.filter(function (x) { return x.id !== rId; });
        saveDb(db);
        return jsonResp(200, { success: true });
      }
    }

    var mDel = pathOnly.match(/^\/api\/admin\/deletion-requests\/(\d+)\/process$/);
    if (mDel && method === 'POST') {
      var dId = Number(mDel[1]);
      var dItem = db.deletionRequests.find(function (x) { return x.id === dId; });
      if (dItem) {
        if (body.action === 'purge') {
          var targetPhone = normalizePhone(dItem.phone);
          db.members = db.members.filter(function (x) { return x.phone !== targetPhone; });
          db.investments = db.investments.filter(function (x) { return x.member_phone !== targetPhone; });
          db.savings = db.savings.filter(function (x) { return x.member_phone !== targetPhone; });
          db.loans = db.loans.filter(function (x) { return x.member_phone !== targetPhone; });
          db.memberCycles = db.memberCycles.filter(function (x) { return x.member_phone !== targetPhone; });
          db.passwordChanges = (db.passwordChanges || []).filter(function (x) { return x.member_phone !== targetPhone; });
          db.requests = db.requests.filter(function (x) { return x.applicant_phone !== targetPhone; });
        }
        dItem.status = body.action === 'reject' ? 'rejected' : 'completed';
        saveDb(db);
      }
      return jsonResp(200, { success: true });
    }

    var mCycExit = pathOnly.match(/^\/api\/admin\/cycle-exit-requests\/(\d+)\/process$/);
    if (mCycExit && method === 'POST') {
      var exId = Number(mCycExit[1]);
      var exAct = String(body.action || '').toLowerCase();
      var exReq = (db.cycleExitRequests || []).find(function (x) { return x.id === exId; });
      if (!exReq) return jsonResp(404, { error: 'Cycle exit request not found.' });
      if (exReq.status !== 'pending') return jsonResp(409, { error: 'Already processed.' });
      var cycTarget = db.memberCycles.find(function (c) { return c.id === exReq.member_cycle_id; });
      if (exAct === 'approve') {
        if (cycTarget) cycTarget.status = exReq.action_type === 'stop' ? 'stopped' : 'exited';
        exReq.status = 'approved';
        exReq.processed_at = nowISO();
        notifyCyclePeersStandalone(db, cycTarget || exReq, exReq.member_name);
        db.clientNotifications.unshift({
          id: nextId(db),
          member_id: exReq.member_id || null,
          member_phone: exReq.member_phone,
          notif_type: 'cycle_exit_approved',
          cycle_name: exReq.cycle_name,
          title: 'Cycle Exit Approved',
          message: 'Your request to exit ' + exReq.cycle_name + ' was approved by Admin.',
          is_read: 0,
          created_at: nowISO()
        });
      } else {
        exReq.status = 'declined';
        exReq.processed_at = nowISO();
        if (cycTarget && cycTarget.status === 'exit_pending') cycTarget.status = 'active';
        db.clientNotifications.unshift({
          id: nextId(db),
          member_id: exReq.member_id || null,
          member_phone: exReq.member_phone,
          notif_type: 'cycle_exit_declined',
          cycle_name: exReq.cycle_name,
          title: 'Cycle Exit Declined',
          message: 'Your request to exit ' + exReq.cycle_name + ' was declined by Admin. Your cycle remains active.',
          is_read: 0,
          created_at: nowISO()
        });
      }
      saveDb(db);
      return jsonResp(200, { success: true, status: exReq.status });
    }

    return jsonResp(404, { error: 'Endpoint not found.' });
  }

  window.ShimogyStandaloneDB = {
    handle: handleStandaloneApi,
    load: loadDb,
    save: saveDb
  };

  function getBearerToken(headers) {
    if (!headers) return '';
    var raw = '';
    if (typeof headers.get === 'function') {
      raw = headers.get('Authorization') || headers.get('authorization') || '';
    } else {
      raw = headers.Authorization || headers.authorization || '';
    }
    return raw.indexOf('Bearer ') === 0 ? raw.slice(7).trim() : '';
  }

  function parseJsonBody(init) {
    var body = {};
    if (init && init.body && typeof init.body === 'string') {
      try { body = JSON.parse(init.body); } catch (_e) { body = {}; }
    }
    return body;
  }

  // Transparent fetch adapter for /api/* calls
  // Priority over HTTP(S): Live Express + Supabase PostgreSQL (/api/*) -> Static Supabase REST -> Cloud Firestore -> LocalStorage
  var nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  try {
    if (nativeFetch) window.ShimogyNativeFetch = nativeFetch;
  } catch (_e) {}

  function fallbackStaticServices(input, init, url, pathOnly, method, body, token) {
    var sb = window.ShimogySupabase;
    var cloud = window.ShimogyCloud;

    if (pathOnly === '/api/csrf-token' && method === 'GET') {
      return Promise.resolve(jsonResp(200, { csrfToken: '' }));
    }

    var sbReadyPromise = (sb && typeof sb.ensureReady === 'function')
      ? sb.ensureReady()
      : Promise.resolve(Boolean(sb && typeof sb.isConfigured === 'function' && sb.isConfigured()));

    return sbReadyPromise.then(function (sbConfigured) {
      // 1. Live Supabase Auth + PostgREST bridge (all devices, static hosts, Cloudflare Pages, Shared URLs)
      if (sbConfigured && sb && typeof sb.handleApi === 'function') {
        return sb.handleApi(url, method, body, token).then(function (sbResp) {
          if (sbResp && typeof sbResp.status === 'number') {
            return jsonResp(sbResp.status, sbResp.data);
          }
          return tryCloudOrLocal(url, init, pathOnly, method, body, token, cloud);
        });
      }

      if (sbConfigured && sb && sb.isSchemaReady()) {
        if (pathOnly === '/api/site-data' && method === 'GET') {
          return sb.getPublicSiteData().then(function (sbData) {
            if (sbData) return jsonResp(200, sbData);
            return tryCloudOrLocal(url, init, pathOnly, method, body, token, cloud);
          });
        }
        if (pathOnly === '/api/requests' && method === 'POST') {
          if (!body.request_type || !body.applicant_name || !body.applicant_phone) {
            return Promise.resolve(jsonResp(400, { error: 'Full name, phone number, and request type are required.' }));
          }
          if (!body.age_confirmed) {
            return Promise.resolve(jsonResp(400, { error: 'Age verification or parent/guardian consent confirmation is required.' }));
          }
          return sb.createServiceRequest(body).then(function (sbRes) {
            if (sbRes) return jsonResp(201, sbRes);
            return tryCloudOrLocal(url, init, pathOnly, method, body, token, cloud);
          });
        }
        if (pathOnly === '/api/deletion-requests' && method === 'POST') {
          if (!body.full_name || !body.phone) {
            return Promise.resolve(jsonResp(400, { error: 'Full name and registered phone number are required.' }));
          }
          return sb.createDeletionRequest(body).then(function (sbDelRes) {
            if (sbDelRes) return jsonResp(201, sbDelRes);
            return tryCloudOrLocal(url, init, pathOnly, method, body, token, cloud);
          });
        }
      }

      return tryCloudOrLocal(url, init, pathOnly, method, body, token, cloud);
    });
  }

  function tryCloudOrLocal(url, init, pathOnly, method, body, token, cloud) {
    var isHttp = typeof window !== 'undefined' && window.location && window.location.protocol !== 'file:';

    // Over HTTP/HTTPS, NEVER fall back to localStorage for Admin or Client Portal operations.
    if (isHttp) {
      if (pathOnly === '/api/site-data' && method === 'GET' && cloud && typeof cloud.getPublicSiteData === 'function') {
        return cloud.getPublicSiteData()
          .then(function (cloudData) {
            return cloudData ? jsonResp(200, cloudData) : jsonResp(503, { error: 'Unable to load service details right now. Please try again shortly.' });
          })
          .catch(function () {
            return jsonResp(503, { error: 'Unable to load service details right now. Please try again shortly.' });
          });
      }
      if (pathOnly === '/api/logout' && method === 'POST') {
        if (cloud && typeof cloud.signOutCloud === 'function') cloud.signOutCloud().catch(function () {});
        return Promise.resolve(jsonResp(200, { success: true }));
      }
      return Promise.resolve(jsonResp(503, {
        error: 'Unable to connect right now. Please check your internet connection and try again.'
      }));
    }

    // Offline file:// desktop bundle fallback only
    if (cloud && typeof cloud.isEnabled === 'function' && cloud.isEnabled()) {
      if (pathOnly === '/api/site-data' && method === 'GET') {
        return cloud.getPublicSiteData()
          .then(function (cloudData) {
            return cloudData ? jsonResp(200, cloudData) : handleStandaloneApi(url, init);
          })
          .catch(function () { return handleStandaloneApi(url, init); });
      }
      if (pathOnly === '/api/requests' && method === 'POST') {
        if (!body.request_type || !body.applicant_name || !body.applicant_phone || !body.age_confirmed) {
          return Promise.resolve(handleStandaloneApi(url, init));
        }
        return cloud.createServiceRequest(body)
          .then(function (res) { return jsonResp(201, res); })
          .catch(function () { return handleStandaloneApi(url, init); });
      }
      if (pathOnly === '/api/deletion-requests' && method === 'POST') {
        if (!body.full_name || !body.phone) return Promise.resolve(handleStandaloneApi(url, init));
        return cloud.createDeletionRequest(body)
          .then(function (res) { return jsonResp(201, res); })
          .catch(function () { return handleStandaloneApi(url, init); });
      }
      if (pathOnly === '/api/member/login' && method === 'POST') {
        return cloud.loginMemberByPhonePassword(body.phone || body.email || '', body.password || '')
          .then(function (cloudRes) { return cloudRes ? jsonResp(200, cloudRes) : handleStandaloneApi(url, init); })
          .catch(function () { return handleStandaloneApi(url, init); });
      }
      if (pathOnly === '/api/member/me' && method === 'GET' && (token.indexOf('cloud_portal_') === 0 || token.indexOf('cloud_mem_uid_') === 0)) {
        var waitReady = token.indexOf('cloud_mem_uid_') === 0 && typeof cloud.waitForAuthReady === 'function'
          ? cloud.waitForAuthReady()
          : Promise.resolve();
        return waitReady
          .then(function () { return cloud.fetchMemberSessionFromCloud(token); })
          .then(function (res) { return res ? jsonResp(200, res) : jsonResp(401, { error: 'Session expired. Please sign in again.' }); })
          .catch(function () { return jsonResp(401, { error: 'Unable to load portfolio.' }); });
      }
      if (pathOnly === '/api/logout' && method === 'POST') {
        var shouldCloudOut = token.indexOf('cloud_') === 0 || (typeof cloud.isAdminSignedIn === 'function' && cloud.isAdminSignedIn());
        if (shouldCloudOut && typeof cloud.signOutCloud === 'function') cloud.signOutCloud().catch(function () {});
        return Promise.resolve(jsonResp(200, { success: true }));
      }
      if (pathOnly.indexOf('/api/admin/') === 0 && pathOnly !== '/api/admin/login' && pathOnly !== '/api/admin/google-login') {
        var authWait = typeof cloud.waitForAuthReady === 'function' ? cloud.waitForAuthReady() : Promise.resolve();
        return authWait.then(function () {
          if (cloud.isAdminSignedIn()) {
            return cloud.handleAdminApi(pathOnly, method, body).then(function (cloudResp) {
              return cloudResp ? jsonResp(cloudResp.status, cloudResp.data) : handleStandaloneApi(url, init);
            });
          }
          return handleStandaloneApi(url, init);
        });
      }
    }

    return Promise.resolve(handleStandaloneApi(url, init));
  }

  function delayMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function fetchWithRetry(input, init, attempt) {
    var retryDelays = [400, 1100];
    return nativeFetch(input, init)
      .then(function (res) {
        var ct = ((res.headers && res.headers.get('content-type')) || '').toLowerCase();
        var disp = ((res.headers && res.headers.get('content-disposition')) || '').toLowerCase();
        var isApiPayload =
          ct.indexOf('application/json') !== -1 ||
          ct.indexOf('application/sql') !== -1 ||
          ct.indexOf('text/csv') !== -1 ||
          ct.indexOf('application/msword') !== -1 ||
          ct.indexOf('application/vnd.ms-excel') !== -1 ||
          ct.indexOf('application/vnd.openxmlformats') !== -1 ||
          ct.indexOf('application/pdf') !== -1 ||
          ct.indexOf('application/octet-stream') !== -1 ||
          disp.indexOf('attachment') !== -1;
        var shouldRetry = (res.status === 502 || res.status === 503 || res.status === 504) && attempt < retryDelays.length;
        if (shouldRetry) {
          return delayMs(retryDelays[attempt]).then(function () {
            return fetchWithRetry(input, init, attempt + 1);
          });
        }
        return { res: res, isJson: isApiPayload };
      })
      .catch(function (err) {
        if (attempt < retryDelays.length) {
          return delayMs(retryDelays[attempt]).then(function () {
            return fetchWithRetry(input, init, attempt + 1);
          });
        }
        throw err;
      });
  }

  var staticHostDetected = false;

  var shimogyFetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    try {
      if (window.location && window.location.origin && url.indexOf(window.location.origin + '/api/') === 0) {
        url = url.slice(window.location.origin.length);
      }
    } catch (_e) {}
    var isApi = url.indexOf('/api/') === 0 && url.indexOf('/api/media/') !== 0;

    if (!isApi) {
      if (!nativeFetch) {
        return Promise.reject(new Error('Network fetch is unavailable in this environment.'));
      }
      return nativeFetch(input, init);
    }

    var pathOnly = String(url).split('?')[0];
    var method = String((init && init.method) || 'GET').toUpperCase();
    var body = parseJsonBody(init);
    var token = getBearerToken(init && init.headers);

    if (token.indexOf('cloud_') === 0 && window.ShimogyCloud) {
      return tryCloudOrLocal(url, init, pathOnly, method, body, token, window.ShimogyCloud);
    }

    // Try Express backend first when available; once a static host or auth redirect returns non-JSON, go straight to live Supabase
    if (nativeFetch && window.location.protocol !== 'file:' && !staticHostDetected) {
      return fetchWithRetry(input, init, 0)
        .then(function (outcome) {
          var res = outcome.res;
          if (!outcome.isJson) {
            var redirectedOffOrigin = false;
            try {
              if (res.redirected && res.url) {
                redirectedOffOrigin = new URL(res.url).origin !== window.location.origin;
              }
            } catch (_e) {}
            if (res.status === 404 || res.status === 405 || redirectedOffOrigin) {
              staticHostDetected = true;
              try { window.__SHIMOGY_STATIC_HOST = true; } catch (_e) {}
            }
            return fallbackStaticServices(input, init, url, pathOnly, method, body, token);
          }
          return res;
        })
        .catch(function () {
          return fallbackStaticServices(input, init, url, pathOnly, method, body, token);
        });
    }

    return fallbackStaticServices(input, init, url, pathOnly, method, body, token);
  };

  try {
    window.shimogyFetch = shimogyFetch;
  } catch (_e) {}

  try {
    var ownDesc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (!ownDesc || ownDesc.configurable) {
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        writable: true,
        enumerable: true,
        value: shimogyFetch
      });
    } else if (ownDesc.writable) {
      window.fetch = shimogyFetch;
    }
  } catch (_e) {
    // Some locked-down browser sandboxes expose fetch as a non-configurable getter;
    // window.shimogyFetch handles all internal API calls safely without throwing.
  }
})();


