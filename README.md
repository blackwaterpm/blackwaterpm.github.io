# Blackwater PM

Project management for a general contractor: schedules, budgets, pay applications, subcontracts, plans with a 3D walkthrough, RFIs, daily logs, punch lists and a time clock.

Live at https://blackwaterpm.github.io

## Where data lives

This site ships with no job data. Everything you enter is saved in your own browser on that device (records in localStorage, plan sheets in IndexedDB). Nothing is sent to a server.

- **Back up or move data:** Settings > Export backup saves a .json file. Settings > Import backup (or Import a backup on the first screen) loads it on another phone or computer. Plan sheets are not in the backup.
- **Time clock:** each punch records the phone's GPS location when you allow it (otherwise the job site address) and the current weather from [Open-Meteo](https://open-meteo.com), which is free and needs no key. The job address is looked up on OpenStreetMap when GPS is off.
