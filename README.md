# ExcluSite

Hide unwanted websites from Google Search. Add a domain to your blacklist and ExcluSite removes matching results as you browse, including results from its subdomains.

[![Firefox Add-on](https://img.shields.io/amo/v/exclusite?label=Firefox%20Add-on)](https://addons.mozilla.org/firefox/addon/exclusite/)
[![GPL-3.0 license](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](https://www.gnu.org/licenses/gpl-3.0.html)

## What it does

- Filters matching websites from Google Search results.
- Optionally hides sponsored results that match your blacklist.
- Keeps the blacklist available in the toolbar popup and options page.
- Imports and exports the blacklist as JSON.
- Provides an optional activity logger with filtering counts.

## Install

Install [ExcluSite from Firefox Add-ons](https://addons.mozilla.org/firefox/addon/exclusite/), then open the extension from the Firefox toolbar to manage your blacklist.

To run the development version:

1. Clone this repository.
2. Open `about:debugging` in Firefox and select **This Firefox**.
3. Choose **Load Temporary Add-on…** and select this repository's `manifest.json`.

## Use

Open the toolbar popup to add or remove a domain. Use the settings page to edit the list, clear it, or import and export a JSON file.

Enter domains without a protocol or `www` prefix (for example, `example.com`). A domain entry also matches its subdomains. Filtering can be enabled or disabled in settings; sponsored-content filtering and the activity logger are optional.

## License

ExcluSite is licensed under the [GNU General Public License, version 3](LICENSE).
