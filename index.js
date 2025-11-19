const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const util = require('util');

const execPromise = util.promisify(exec);

// Configuration
const SETTINGS = {
    syncDirectory: 'Granola',
    includeAttendeeTags: true,
    excludeMyNameFromTags: true,
    myName: 'Alistair Duck', // Should be configurable or fetched
    attendeeTagTemplate: '#person/{name}',
    folderTagTemplate: '#folder/{name}',
    includeGranolaUrl: true,
    dateFormat: 'YYYY-MM-DD',
    testMode: process.argv.includes('--test'),
    testLimit: 10,
    batchSize: 1000 // Limit for full sync (increase from 100 if needed)
};

class GranolaAppleNotesSync {
    constructor() {
        this.documentToFolderMap = {};
    }

    async run() {
        console.log('Starting Granola to Apple Notes sync...');
        if (SETTINGS.testMode) {
            console.log(`Test mode enabled: Will only sync first ${SETTINGS.testLimit} notes.`);
        }

        try {
            // 1. Load Credentials
            const token = await this.loadCredentials();
            if (!token) {
                console.error('Failed to load credentials. Please ensure you are logged into Granola app.');
                return;
            }
            console.log('Credentials loaded.');

            // 2. Fetch Documents
            // If test mode, we still fetch but process fewer.
            // If not test mode, we assume "all" is desired, so we use a larger limit.
            const limit = SETTINGS.testMode ? 100 : SETTINGS.batchSize;
            const documents = await this.fetchGranolaDocuments(token, limit);
            
            if (!documents) {
                console.error('Failed to fetch documents.');
                return;
            }
            console.log(`Fetched ${documents.length} documents.`);

            // 3. Fetch Folders
            await this.fetchGranolaFolders(token);

            // 4. Ensure "Granola" folder exists in Apple Notes
            await this.ensureAppleNotesFolder(SETTINGS.syncDirectory);

            // 5. Process Documents
            // Apply test mode limit if enabled
            let docsToProcess = documents;
            if (SETTINGS.testMode) {
                docsToProcess = documents.slice(0, SETTINGS.testLimit);
            }

            let syncedCount = 0;
            const totalDocs = docsToProcess.length;
            
            for (let i = 0; i < totalDocs; i++) {
                const doc = docsToProcess[i];
                const progress = `[${i + 1}/${totalDocs}]`;
                
                try {
                    // Pass progress string to processDocument to log with context
                    const success = await this.processDocument(doc, token, progress);
                    if (success) syncedCount++;
                } catch (error) {
                    console.error(`${progress} Error processing document "${doc.title}" (ID: ${doc.id}):`);
                    console.error(`  Reason: ${error.message}`);
                }
            }

            console.log(`Sync complete. Synced ${syncedCount} notes.`);

        } catch (error) {
            console.error('Sync failed:', error);
        }
    }

    async loadCredentials() {
        const homedir = os.homedir();
        const userInfo = os.userInfo();
        
        const authPaths = [
            path.resolve(homedir, 'Users', userInfo.username, 'Library/Application Support/Granola/supabase.json'),
            path.resolve(homedir, 'Library/Application Support/Granola/supabase.json')
        ];

        for (const authPath of authPaths) {
            try {
                if (!fs.existsSync(authPath)) continue;

                const credentialsFile = fs.readFileSync(authPath, 'utf8');
                const data = JSON.parse(credentialsFile);
                
                let accessToken = null;
                
                if (data.workos_tokens) {
                    try {
                        const workosTokens = typeof data.workos_tokens === 'string' ? JSON.parse(data.workos_tokens) : data.workos_tokens;
                        accessToken = workosTokens.access_token;
                    } catch (e) {
                        accessToken = data.workos_tokens.access_token;
                    }
                }
                
                if (!accessToken && data.cognito_tokens) {
                    try {
                        const cognitoTokens = typeof data.cognito_tokens === 'string' ? JSON.parse(data.cognito_tokens) : data.cognito_tokens;
                        accessToken = cognitoTokens.access_token;
                    } catch (e) {
                        accessToken = data.cognito_tokens.access_token;
                    }
                }
                
                if (accessToken) return accessToken;
            } catch (error) {
                console.error('Error reading credentials from', authPath, ':', error.message);
            }
        }
        return null;
    }

    async fetchGranolaDocuments(token, limit = 100) {
        try {
            const response = await fetch('https://api.granola.ai/v2/get-documents', {
                method: 'POST',
                headers: {
                    'Authorization': 'Bearer ' + token,
                    'Content-Type': 'application/json',
                    'User-Agent': 'Granola-AppleNotes/1.0',
                    'X-Client-Version': '5.354.0'
                },
                body: JSON.stringify({
                    limit: limit,
                    offset: 0,
                    include_last_viewed_panel: true
                })
            });

            if (!response.ok) throw new Error(`API Error: ${response.statusText}`);
            
            const apiResponse = await response.json();
            return apiResponse.docs;
        } catch (error) {
            console.error('Error fetching documents:', error);
            return null;
        }
    }

    async fetchGranolaFolders(token) {
        try {
            const response = await fetch('https://api.granola.ai/v1/get-document-lists-metadata', {
                method: 'POST',
                headers: {
                    'Authorization': 'Bearer ' + token,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    include_document_ids: true,
                    include_only_joined_lists: false
                })
            });

            if (!response.ok) return;

            const apiResponse = await response.json();
            if (apiResponse && apiResponse.lists) {
                const folders = Object.values(apiResponse.lists);
                this.documentToFolderMap = {};
                for (const folder of folders) {
                    if (folder.document_ids) {
                        for (const docId of folder.document_ids) {
                            this.documentToFolderMap[docId] = folder;
                        }
                    }
                }
            }
        } catch (error) {
            console.error('Error fetching folders:', error);
        }
    }

    async processDocument(doc, token, progress = '') {
        const title = doc.title || 'Untitled Granola Note';
        const docId = doc.id;
        
        // Get content
        let contentToParse = null;
        if (doc.last_viewed_panel && doc.last_viewed_panel.content && doc.last_viewed_panel.content.type === 'doc') {
            contentToParse = doc.last_viewed_panel.content;
        }

        if (!contentToParse) {
             throw new Error('No content found in document (last_viewed_panel is empty or invalid format).');
        }

        // Convert content to HTML
        let htmlContent = this.convertProseMirrorToHtml(contentToParse);
        
        // Ensure title is the first line of the body for Apple Notes
        // Apple Notes uses the first line as the display title in the list view
        // htmlContent = `<h1>${title}</h1>` + htmlContent;

        // Add Metadata (Attendees, Tags, Link)
        const footerHtml = this.generateFooterHtml(doc);
        htmlContent += footerHtml;

        // Add hidden ID for syncing
        htmlContent += `<div style="color: #999; font-size: 10px; margin-top: 20px;">Granola ID: ${docId}</div>`;

        // Sync to Apple Notes
        await this.syncToAppleNotes(docId, title, htmlContent, progress);
        return true;
    }

    convertProseMirrorToHtml(content) {
        if (!content || !content.content) return '';

        const processNode = (node) => {
            if (!node) return '';
            const type = node.type;
            const children = node.content || [];
            
            if (type === 'doc') {
                return children.map(processNode).join('');
            }

            if (type === 'heading') {
                const level = node.attrs?.level || 1;
                return `<h${level}>${children.map(processNode).join('')}</h${level}>`;
            }

            if (type === 'paragraph') {
                // Empty paragraph is a break
                if (children.length === 0) return '<br>';
                return `<p>${children.map(processNode).join('')}</p>`;
            }

            if (type === 'bulletList') {
                return `<ul>${children.map(processNode).join('')}</ul>`;
            }

            if (type === 'orderedList') {
                return `<ol>${children.map(processNode).join('')}</ol>`;
            }

            if (type === 'listItem') {
                return `<li>${children.map(processNode).join('')}</li>`;
            }

            if (type === 'text') {
                let text = this.escapeHtml(node.text || '');
                // Apply marks if any (bold, italic, link)
                if (node.marks) {
                    for (const mark of node.marks) {
                        if (mark.type === 'strong' || mark.type === 'bold') text = `<b>${text}</b>`;
                        if (mark.type === 'em' || mark.type === 'italic') text = `<i>${text}</i>`;
                        if (mark.type === 'link') text = `<a href="${mark.attrs.href}">${text}</a>`;
                    }
                }
                return text;
            }

            // Fallback for container nodes
            return children.map(processNode).join('');
        };

        return processNode(content);
    }

    escapeHtml(text) {
        return text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    generateFooterHtml(doc) {
        let html = '<br><hr><br>';
        
        // Granola URL
        if (SETTINGS.includeGranolaUrl) {
            html += `<p><a href="https://notes.granola.ai/d/${doc.id}">Open in Granola</a></p>`;
        }

        // Attendees
        const attendees = this.extractAttendeeNames(doc);
        const tags = [];

        // Generate Attendee Tags
        if (SETTINGS.includeAttendeeTags) {
             attendees.forEach(name => {
                if (SETTINGS.excludeMyNameFromTags && name.toLowerCase().includes(SETTINGS.myName.toLowerCase())) return;
                const cleanName = name.replace(/[^\w]/g, '').toLowerCase();
                tags.push(`#person/${cleanName}`);
            });
        }

        // Generate Folder Tags
        if (this.documentToFolderMap[doc.id]) {
            const folderName = this.documentToFolderMap[doc.id].title;
            const cleanFolder = folderName.replace(/[^\w]/g, '').toLowerCase();
            tags.push(`#folder/${cleanFolder}`);
        }

        if (tags.length > 0) {
            html += `<p>${tags.join(' ')}</p>`;
        }

        return html;
    }

    extractAttendeeNames(doc) {
        const attendees = new Set();
        if (doc.people && Array.isArray(doc.people)) {
            doc.people.forEach(p => {
                if (p.name) attendees.add(p.name);
                else if (p.display_name) attendees.add(p.display_name);
                else if (p.email) attendees.add(p.email.split('@')[0]);
            });
        }
        return Array.from(attendees);
    }

    async ensureAppleNotesFolder(folderName) {
        const script = `
            tell application "Notes"
                if not (exists folder "${folderName}") then
                    make new folder with properties {name: "${folderName}"}
                end if
            end tell
        `;
        await this.runAppleScript(script);
    }

    async syncToAppleNotes(docId, title, htmlBody, progress = '') {
        // 1. Check if note exists
        const findScript = `
            tell application "Notes"
                try
                    set foundNotes to notes of folder "${SETTINGS.syncDirectory}" whose body contains "Granola ID: ${docId}"
                    if (count of foundNotes) > 0 then
                        return id of item 1 of foundNotes
                    else
                        return "MISSING"
                    end if
                on error
                    return "MISSING"
                end try
            end tell
        `;
        
        const noteId = (await this.runAppleScript(findScript)).trim();

        // Escape HTML for AppleScript string
        // We need to escape backslashes and double quotes for the AppleScript string literal
        const escapedBody = htmlBody.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const escapedTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

        if (noteId && noteId !== "MISSING") {
            // Update
            console.log(`${progress} Updating existing note: ${title}`);
            
            // For updates, we MUST update the name (title) explicitly because Apple Notes doesn't automatically
            // update the title when the body changes, and we want to ensure the title is correct.
            // However, Apple Notes doesn't automatically prepend the title to the body on update like it does on create.
            // So if we just update the body, the title might disappear from the note content if it was only there implicitly.
            // BUT, the user says "on resync the title is being lost and the first line of text... is becoming the title".
            // This implies the original title is gone from the body, and whatever is first in HTML becomes the new title?
            
            // Let's ensure the title is in the body content for updates, similar to how we wanted it for create but avoided duplication.
            // Wait, if we add it to body on update, will it duplicate?
            // If we rely on "name" property, Apple Notes keeps that as the title in the list.
            // If the body doesn't have the title, does Apple Notes strip it from the top of the visual note?
            // Yes, in Apple Notes, the title is just the first line. If we replace the body with something that doesn't start with title, 
            // the note's title effectively changes to whatever that new first line is.
            
            // So for update, we MUST prepend the title to the body content to maintain it.
            const bodyWithTitle = `<h1>${title}</h1>` + htmlBody;
            const escapedBodyWithTitle = bodyWithTitle.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

            const updateScript = `
                tell application "Notes"
                    set theNote to note id "${noteId}"
                    set name of theNote to "${escapedTitle}"
                    set body of theNote to "${escapedBodyWithTitle}"
                end tell
            `;
            await this.runAppleScript(updateScript);
        } else {
            // Create
            console.log(`${progress} Creating new note: ${title}`);
            // When creating a new note with "make new note with properties {name:..., body:...}"
            // Apple Notes automatically puts the name as the first line of the body if it's not there.
            // If we ALSO put it there, we get it twice.
            // However, if we DON'T put it there, and just set the name property, Apple Notes ensures it's the title.
            // The issue described is "initial import has title twice". 
            // My previous change added `<h1>${title}</h1>` to `htmlContent` (which becomes `escapedBody`).
            // If we remove that explicit addition, Apple Notes should handle the title from the `name` property.
            
            const createScript = `
                tell application "Notes"
                    make new note at folder "${SETTINGS.syncDirectory}" with properties {name: "${escapedTitle}", body: "${escapedBody}"}
                end tell
            `;
            await this.runAppleScript(createScript);
        }
    }

    async runAppleScript(script) {
        try {
            const { stdout } = await execPromise(`osascript -e '${script.replace(/'/g, "'\\''")}'`);
            return stdout;
        } catch (error) {
            // We don't assume to just rethrow here, we want cleaner error logs upstream.
            // But for now, let's throw with the message.
            throw new Error(error.message); 
        }
    }
}

// Run
const syncer = new GranolaAppleNotesSync();
syncer.run();
