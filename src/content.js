class Extension {
  constructor() {
    this.port = browser.runtime.connect({name: "content-logger"});
    this.searchQueryPort = browser.runtime.connect({name: "searchQuery"});
this.port.onDisconnect.addListener(() => {
  this.port = browser.runtime.connect({name: "content-logger"});
});

    this.observer = null;

    this.urlCheckPromises = new Map();
    this.blacklistedWebsites = new Set();
    this.blacklistedWebsitesPromise = Promise.resolve(new Set());
    this.messageQueue = [];
    this.addedNodesQueue = [];

    this.filteredCount = 0;
    this.filteredUrls = new Set();
    this.processedResults = new Set();
    this.displayedResults = new Set();

    this.filteredAdsCount = 0;
    this.filteredContainersCount = 0;
    this.newAdsCount = 0;

    this.lastSearchQuery = '';
    this.searchId = 0;

    const storage = browser.storage.sync || browser.storage.local;
    storage.get(['enableSearchFilter', 'enableSponsoredFilter', 'enableLogger'], (data) => {
      this.enableSearchFilter = data.enableSearchFilter;
      this.enableSponsoredFilter = data.enableSponsoredFilter;
      this.enableLogger = data.enableLogger;
    });

    this.fetchAndSetBlacklist();
  }

  async fetchAndSetBlacklist() {
    try {
      const response = await browser.runtime.sendMessage({ command: 'getBlacklist' });
      if (response && response.blacklistedWebsites) {
        this.blacklistedWebsites = new Set(response.blacklistedWebsites);
        this.blacklistedWebsitesPromise = Promise.resolve(new Set(response.blacklistedWebsites));
      }
    } catch (e) {
      console.error('Failed to fetch blacklist:', e);
    }
  }

  setupListeners() {
    browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.command === 'updateBlacklist' && request.blacklistedWebsites) {
        this.blacklistedWebsites = new Set(request.blacklistedWebsites);
        this.blacklistedWebsitesPromise = Promise.resolve(new Set(request.blacklistedWebsites));
        this.filterSearchResults(this.blacklistedWebsites, true);
        return;
      }
      if (request.command === 'rejudge') {
        this.filterSearchResults(this.blacklistedWebsites, true);
        return;
      }
      if (request.command === 'ready') {
        sendResponse({ ready: true });
        return;
      } else if (request.command === 'test') {
        sendResponse({status: 'ok'});
      } else if (request.command === 'updateState') {
        this.updateState(request.key, request.newValue);
      }
    });
    this.blacklistedWebsitesPromise.then(() => this.setupObserver());
  }

  updateState(key, newValue) {
    try {
      switch (key) {
        case 'enableSearchFilter':
          this.enableSearchFilter = newValue;
          break;
        case 'enableSponsoredFilter':
          this.enableSponsoredFilter = newValue;
          break;
        case 'enableLogger':
          this.enableLogger = newValue;
          this.setupSearchBoxObserver();
          break;
        default:
          throw new Error(`Invalid key: ${key}`);
      }
    } catch (error) {
      console.error(`Error in updateState: ${error.message}`);
    }
  }
  
  handleAddedNode(node) {
    return this.filterSearchResults(true);
  }

  async processAddedNodes() {
    while (this.addedNodesQueue.length > 0) {
      const node = this.addedNodesQueue.shift();
      await this.handleAddedNode(node);
    }
  }

  handleRemovedNode(node) {
    this.processedResults.delete(node);
  }

  setupObserver() {
    this.observer = new MutationObserver((mutations) => {
    // Get the current URL
    let url = new URL(window.location.href);

    if (/google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(url.hostname) && url.pathname.startsWith('/search')) {
      let tbm = url.searchParams.get('tbm');
      let specializedSearchTypes = ['isch', 'vid', 'nws', 'shop', 'bks', 'fin'];

      if (specializedSearchTypes.includes(tbm)) {
        this.observer.disconnect();
        return;
      }
    }

    mutations.forEach(mutation => {
      try {
        mutation.addedNodes.forEach(node => {
          if (node instanceof HTMLElement && !this.processedResults.has(node)) {
            this.addedNodesQueue.push(node);
            this.processedResults.add(node);
          }
        });

        mutation.removedNodes.forEach(node => {
          if (node instanceof HTMLElement && this.processedResults.has(node)) {
            this.handleRemovedNode(node);
          }
        });
      } catch (error) {
        console.error('Error processing mutation:', error);
      }
    });
    
    if (this.addedNodesQueue.length > 0) {
      this.processAddedNodes();
    }
  });

  this.observer.observe(document, { childList: true, subtree: true });

  window.addEventListener('popstate', this.handlePageNavigation.bind(this));
}

handlePageNavigation = async () => {
  let url = new URL(window.location.href);

  if (/google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(url.hostname) && url.pathname.startsWith('/search')) {
    let tbm = url.searchParams.get('tbm');
    let specializedSearchTypes = ['isch', 'vid', 'nws', 'shop', 'bks', 'fin'];

    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    await Promise.all(Array.from(this.processedResults, node => this.handleAddedNode(node)));

    this.processedResults.clear();
    this.filteredUrls.clear();

    if (!specializedSearchTypes.includes(tbm)) {
      this.setupObserver(this.blacklistedWebsites);
    }
  } else {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}

  normalizeWebsite(website) {
    return website.replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '').toLowerCase();
  }

  isPatternBlacklisted(hostname) {
    if (!hostname || this.blacklistedWebsites.size === 0) return false;
    hostname = hostname.toLowerCase();
    // Direct match
    if (this.blacklistedWebsites.has(hostname)) return true;
    // Wildcard and subdomain match
    const parts = hostname.split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const sub = parts.slice(i).join('.');
      if (this.blacklistedWebsites.has(sub)) return true;
      if (this.blacklistedWebsites.has('*.' + sub)) return true;
    }
    // Wildcard root
    if (this.blacklistedWebsites.has('*')) return true;
    return false;
  }

  isBlacklisted(url) {
    if (this.urlCheckPromises.has(url)) {
      return this.urlCheckPromises.get(url);
    }
    let checkPromise = new Promise((resolve) => {
      let hostname = null;
      try {
        hostname = (new URL(url)).hostname;
      } catch (e) {
        resolve(false);
        return;
      }
      this.blacklistedWebsitesPromise.then(() => {
        resolve(this.isPatternBlacklisted(hostname));
      });
    });
    this.urlCheckPromises.set(url, checkPromise);
    checkPromise.finally(() => {
      this.urlCheckPromises.delete(url);
    });
    return checkPromise;
  }

  isDtldBlacklisted(dtld) {
    if (!dtld || this.blacklistedWebsites.size === 0) return false;
    const normalizedDtld = this.normalizeWebsite(dtld);
    return this.isPatternBlacklisted(normalizedDtld);
  }

isBlacklisted(url) {
  if (this.urlCheckPromises.has(url)) {
    return this.urlCheckPromises.get(url);
  }

  let checkPromise = new Promise((resolve) => {
    let actualUrl;
    let hostname;
    try {
      actualUrl = new URL(url);
      hostname = actualUrl.hostname.toLowerCase();
    } catch (error) {
      resolve(false);
      return;
    }    

    if (hostname) {
      this.blacklistedWebsitesPromise.then(blacklistedWebsites => {
        let isBlacklisted = hostname.split('.').some((part, index, parts) => {
          let subdomain = parts.slice(index).join('.');
          return blacklistedWebsites.has(subdomain);
        });
        resolve(isBlacklisted);
      });
    } else {
      resolve(false);
    }
  });

  this.urlCheckPromises.set(url, checkPromise);

  checkPromise.finally(() => {
    this.urlCheckPromises.delete(url);
  });

  return checkPromise;
}

getTabId() {
  return new Promise(resolve => {
    browser.runtime.sendMessage({command: 'getTabId'}, function(response) {
      resolve(response.tabId);
    });
  });
}

  async setupSearchBoxObserver() {
    if (!this.enableLogger) {
      if (this.searchBoxObserver) {
        this.searchBoxObserver.disconnect();
      }
      return;
    }
    this.searchBoxObserver = new MutationObserver(async (mutations) => {
      const searchBox = document.querySelector('input[name="q"]');
      if (searchBox && searchBox.value !== this.lastSearchQuery) {
        // Robust: increment searchId and update lastSearchQuery on every new search
        this.searchId++;
        this.lastSearchQuery = searchBox.value;
        this.displayedResults.clear();
        let tabId = await this.getTabId();
        if (tabId !== undefined) {
          this.sendportMessage(this.searchQueryPort, {
            command: 'searchQueryChanged',
            newSearchQuery: searchBox.value,
            searchId: this.searchId,
            timestamp: Date.now(),
            tabId: tabId
          });
        }
      }
    });
    this.searchBoxObserver.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['value'] });
  }

sendportMessage(port, message) {
  let retries = 3;
  let delay = 500;

  const tryPostMessage = () => {
    try {
      port.postMessage(message);
      if (this.messageQueue.length > 0) {
        this.sendportMessage(port, this.messageQueue.shift());
      }
    } catch (error) {
      if (retries > 0) {
        retries--;
        port = browser.runtime.connect({name: "searchQuery"});
        setTimeout(tryPostMessage, delay);
        delay *= 2;
      } else {
        this.messageQueue.push(message);
      }
    }
  }

  tryPostMessage();
}

identifyElements(selector) {
  return document.querySelectorAll(selector);
}

buildFilteredMessage(url, header, hostname) {
  return {
      type: 'filtered',
      content: `FILTERED - "${header ? header.textContent : url}", Hostname: ${hostname}`
  };
}

  GoogleDescription = {
    root: 'div[data-rpos]',
    link: 'a[href]',
    title: 'h3.LC20lb',
    description: 'div.VwiC3b',
  };

  resultsMap = new Map();
  observerRAF = null;
  observerPending = [];
  observerScheduled = false;

  async processResult(root) {
    let info = this.resultsMap.get(root);
    if (!info) {
      const linkEl = root.querySelector(this.GoogleDescription.link);
      const url = linkEl?.href;
      const title = root.querySelector(this.GoogleDescription.title)?.innerText;
      info = { root, url, title, blocked: false };
      this.resultsMap.set(root, info);
    }
    if (!info.url) return;
    const shouldBlock = await this.isBlacklisted(info.url);
    if (shouldBlock !== info.blocked) {
      info.blocked = shouldBlock;
      root.classList.toggle('advanced-hidden', shouldBlock);

      const messages = [];
      if (shouldBlock) {
        this.filteredCount++;
        messages.push({
          type: 'filtered',
          content: `FILTERED - "${info.title || info.url}", Hostname: ${(new URL(info.url)).hostname}`
        });
      } else {
        messages.push({
          type: 'unfiltered',
          content: `UNFILTERED - "${info.title || info.url}", Hostname: ${(new URL(info.url)).hostname}`
        });
      }
      await this.sendMessages(messages);
    }
  }

  injectAdvancedHiddenStyle() {
    if (document.getElementById('exclusite-advanced-hidden-style')) return;
    const style = document.createElement('style');
    style.id = 'exclusite-advanced-hidden-style';
    style.textContent = `.advanced-hidden { display: none !important; }`;
    document.head.appendChild(style);
  }

  setupSERPObserver() {
    this.injectAdvancedHiddenStyle();

    const roots = Array.from(document.querySelectorAll(this.GoogleDescription.root));
    roots.forEach(root => this.processResult(root));

    const observer = new MutationObserver(records => {
      this.observerPending.push(...records);
      if (!this.observerScheduled) {
        this.observerScheduled = true;
        requestAnimationFrame(() => {

          const touched = new Set();
          for (let { target } of this.observerPending) {
            const r = target.closest(this.GoogleDescription.root);
            if (r) touched.add(r);
          }
          touched.forEach(root => this.processResult(root));
          this.observerPending = [];
          this.observerScheduled = false;
        });
      }
    });
    observer.observe(document, { childList: true, subtree: true });
    this.serpObserver = observer;
  }

  async filterSearchResults(rejudge = false) {
    if (!this.enableSearchFilter) return;
    if (!this.serpObserver) {
      this.setupSERPObserver();
    } else {

      if (rejudge) {
        const roots = Array.from(document.querySelectorAll(this.GoogleDescription.root));
        await Promise.all(roots.map(root => this.processResult(root)));
      }
    }
    await this.filterSponsoredContainers();

    if (this.enableLogger) {
      const filteredMessages = [];
      let filteredCount = 0;
      for (const info of this.resultsMap.values()) {
        if (info.blocked) {
          filteredCount++;
          filteredMessages.push({
            type: 'filtered',
            content: `FILTERED - "${info.title || info.url}", Hostname: ${(new URL(info.url)).hostname}`
          });
        }
      }

      const messages = [
        {
          type: 'stats',
          content: `Number of filtered search results: ${filteredCount}`
        },
        ...filteredMessages
      ];
      await this.sendMessages(messages);
    }
  }

  async sendMessages(messages) {
    if (!this.enableLogger) return;
    let tabId = await this.getTabId();
    if (!messages || messages.length === 0) return;
    // Attach current searchId to all outgoing messages
    const tabbedMessages = messages.map(msg => ({...msg, tabId, searchId: this.searchId}));
    try {
      this.port.postMessage({ command: 'logMessages', messages: tabbedMessages });
    } catch (error) {
      // fallback or queue logic if needed
    }
  }

async sendAdStatsMessages() {
  if (this.newAdsCount === 0) {
    return;
  }

  const adStatsMessage = {
    type: 'adStats',
    content: `Filtered Ads: ${this.filteredAdsCount}`
  };

  this.messageQueue.push(adStatsMessage);

  await this.sendMessages(this.messageQueue);

  this.messageQueue = [];
  this.newAdsCount = 0;
}

isDtldBlacklisted(dtld) {
  if (this.blacklistedWebsites.length === 0) {
    return false;
  }
  const normalizedDtld = this.normalizeWebsite(dtld);
  return this.blacklistedWebsites.has(normalizedDtld);
}

  async filterContainer(container) {
    if (!this.enableSponsoredFilter) {
      return;
    }

    const sponsoredContent = Array.from(this.identifyElements('[data-dtld], [data-entitytype="Ad"]', container));
    if (sponsoredContent.length === 0) {
      return;
    }
    const hasBlacklistedWebsites = this.blacklistedWebsites.size !== 0;
    let promises = sponsoredContent.map(async (content) => {

      let dtld = content.getAttribute('data-dtld');
      let urlToCheck = null;
      if (!dtld) {

        let link = content.querySelector('a[href]');
        if (link) {
          urlToCheck = link.href.trim();
          if (/\/url\?/.test(urlToCheck)) {
            try {
              const urlObj = new URL(urlToCheck);
              urlToCheck = urlObj.searchParams.get('url') || urlToCheck;
            } catch (e) {}
          }
        }
      }
      if ((dtld && this.isDtldBlacklisted(dtld)) || (urlToCheck && await this.isBlacklisted(urlToCheck))) {
        if (hasBlacklistedWebsites && !content.hasAttribute('data-filtered')) {
          this.filteredAdsCount++;
          this.newAdsCount++;
          content.style.display = 'none';
          content.setAttribute('data-filtered', '');
        }
      }
    });
    await Promise.all(promises);
    if (this.newAdsCount > 0) {
      await this.sendAdStatsMessages();
      this.newAdsCount = 0;
    }
  }

  async filterSponsoredContainers() {
    if (!this.enableSponsoredFilter) {
      return;
    }

    const sponsoredContainers = Array.from(this.identifyElements('[data-pla][data-pla-slot], div.uEierd, [data-entitytype="Ad"]'));
    await Promise.all(sponsoredContainers.map(async (container) => {
      if (!container.hasAttribute('data-container-filtered')) {
        await this.filterContainer(container);
        const allBlacklisted = Array.from(container.querySelectorAll('[data-dtld], [data-entitytype="Ad"]')).every(content => content.style.display === 'none');
        if (allBlacklisted && this.blacklistedWebsites.size !== 0) {
          container.style.display = 'none';
          container.setAttribute('data-container-filtered', '');
          this.filteredContainersCount++;
        }
      }
    }));
    if (this.newAdsCount > 0) {
      await this.sendAdStatsMessages();
      this.newAdsCount = 0;
    }
  }
}

const extension = new Extension();
extension.setupListeners();
extension.setupSearchBoxObserver();