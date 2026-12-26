Anonymized, synthetic Steam fixtures (spec 12.37). They are NOT saved live pages: they are small files built from the wording and layout
that src/badges.js and src/freegames.js document. appids are real-looking numbers without meaning; there are no names, cookies or SteamIDs.
Where the project has not confirmed a wording on a live page (the text for a game WITH drops), the fixture follows the guess in the code,
and the registry (steam-integrations.json) says so. If a live page differs, replace the fixture with a sanitized copy and the test will show it.
