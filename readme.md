# Granola to Apple Notes Sync

Automatically sync your [Granola AI](https://granola.ai) meeting notes to Apple Notes.

This tool fetches your notes from Granola and creates/updates them in Apple Notes on macOS.

## Features

- **🔄 One-way Sync**: Fetches notes from Granola and pushes them to Apple Notes.
- **📝 Rich Text**: Converts Granola notes to HTML for Apple Notes (Headings, Lists, Bold/Italic, Links).
- **🏷️ Tags**: Automatically adds `#person/name` and `#folder/name` tags to the bottom of the note.
- **🔗 Links**: Adds a link back to the original Granola note.
- **♻️ Duplicate Prevention**: Uses an internal ID check to update existing notes instead of creating duplicates.
- **🧪 Test Mode**: Safely test your setup by syncing only a few notes at a time.

## Prerequisites

- **macOS**: Required for AppleScript integration with Apple Notes.
- **Granola App**: Must be installed and logged in on your Mac (the tool reads the auth token from your local Granola data).
- **Node.js**: Version 18 or higher.

## Installation

1. Clone this repository.
2. Install dependencies:
   ```bash
   npm install
   ```

## Usage

**Sync All Notes:**
```bash
npm start
```

**Test Mode (Sync only 10 notes):**
```bash
npm start -- --test
```

The script will:
1. Read your Granola authentication token from `~/Library/Application Support/Granola/supabase.json`.
2. Fetch your documents from Granola.
3. Create a folder named "Granola" in Apple Notes if it doesn't exist.
4. Create new notes or update existing ones in that folder.

## Configuration

You can modify the `SETTINGS` object at the top of `index.js` to customize behavior:

```javascript
const SETTINGS = {
    syncDirectory: 'Granola',       // Name of the folder in Apple Notes
    includeAttendeeTags: true,      // Add #person/name tags
    excludeMyNameFromTags: true,    // Exclude your own name
    myName: 'Alistair Duck',        // Your name to exclude from tags
    attendeeTagTemplate: '#person/{name}',
    folderTagTemplate: '#folder/{name}',
    includeGranolaUrl: true,        // Add link to Granola web
    testLimit: 10,                  // Number of notes to sync in test mode
    batchSize: 1000                 // Max notes to sync in standard mode
};
```

## Troubleshooting

- **"Failed to load credentials"**: Ensure you have opened the Granola app and are logged in.
- **AppleScript Errors**: The tool uses AppleScript to talk to the Notes app. Ensure Terminal/VS Code has permission to control "Notes" or "System Events" if prompted.
- **Sync Errors**: Any errors encountered during sync will be reported to the terminal with the document title and specific reason.

## License

MIT
