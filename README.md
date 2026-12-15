# Blackwater PM

Project management for a general contractor: schedules, budgets, pay applications, subcontracts, plans with a 3D walkthrough, RFIs, daily logs, punch lists and a time clock.

Live at https://blackwaterpm.github.io

## Where data lives

This site ships with no job data. Everything you enter is saved in your own browser on that device (records in localStorage, plan sheets in IndexedDB). Nothing is sent to a server.

- **Back up or move data:** Settings > Export backup saves a .json file. Settings > Import backup (or Import a backup on the first screen) loads it on another phone or computer. Plan sheets are not in the backup.
- **Time clock:** each punch records the phone's GPS location when you allow it (otherwise the job site address) and the current weather from [Open-Meteo](https://open-meteo.com), which is free and needs no key. The job address is looked up on OpenStreetMap when GPS is off.
- **Site & earthwork (topography and cut/fill):** in a project, outline the site on an aerial map (Esri imagery, OpenStreetMap streets) to read bare-earth ground elevations from [USGS 3DEP](https://www.usgs.gov/3d-elevation-program) lidar, free with no key (Open-Meteo's coarser terrain model is the fallback), or load a surveyor's point file (CSV/TXT such as PNEZD) for existing grade and, optionally, the civil plan's proposed grade. Set a flat pad or sloped design grade, slab or pavement section, topsoil strip, shrink and swell, and the page shows cut, fill, net haul or import, truck loads, the elevation that balances the site, and a cut/fill map over existing contours. The map library ([Leaflet](https://leafletjs.com), BSD-2) is kept in `js/vendor/leaflet`.
