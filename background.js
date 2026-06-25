// background.js - Service Worker to handle Hunter.io and Snov.io API calls without CORS issues

let snovToken = null;
let snovTokenExpiry = 0;

// Listen for messages from content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'FIND_EMAIL') {
        // Get API key from storage first
        chrome.storage.sync.get(['hunterApiKey'], (result) => {
            const apiKey = result.hunterApiKey;
            
            if (!apiKey) {
                sendResponse({ 
                    success: false, 
                    error: 'No API key configured' 
                });
                return;
            }

            // Parse company name → domain (e.g. "Google LLC" → "google.com")
            let domain = (request.company || '')
                .toLowerCase()
                .replace(/\b(inc|llc|ltd|corp|corporation|limited|group|holdings|co|company|technologies|solutions|services|global|international)\b\.?/gi, '')
                .trim()
                .replace(/[^a-z0-9]/g, '')
                + '.com';

            // Parse full name → first / last
            const nameParts = (request.fullName || '').trim().split(/\s+/);
            const firstName = nameParts[0] || '';
            const lastName = nameParts.slice(1).join(' ') || '';

            console.log('🔍 Parsed for Hunter.io:', { domain, firstName, lastName });
            
            findEmailWithHunter(domain, firstName, lastName, apiKey)
                .then(result => {
                    sendResponse({ success: true, data: result });
                })
                .catch(error => {
                    sendResponse({ success: false, error: error.message });
                });
        });
        
        // Return true to indicate we'll send response asynchronously
        return true;
    }

    if (request.type === 'FIND_EMAIL_SNOV') {
        chrome.storage.sync.get(['snovClientId', 'snovClientSecret'], (result) => {
            const clientId = result.snovClientId;
            const clientSecret = result.snovClientSecret;

            if (!clientId || !clientSecret) {
                sendResponse({ 
                    success: false, 
                    error: 'Snov.io credentials not configured' 
                });
                return;
            }

            // Parse company name → domain (e.g. "Google LLC" → "google.com")
            let domain = (request.company || '')
                .toLowerCase()
                .replace(/\b(inc|llc|ltd|corp|corporation|limited|group|holdings|co|company|technologies|solutions|services|global|international)\b\.?/gi, '')
                .trim()
                .replace(/[^a-z0-9]/g, '')
                + '.com';

            // Parse full name → first / last
            const nameParts = (request.fullName || '').trim().split(/\s+/);
            const firstName = nameParts[0] || '';
            const lastName = nameParts.slice(1).join(' ') || '';

            console.log('🔍 Parsed for Snov.io:', { domain, firstName, lastName });

            findEmailWithSnov(domain, firstName, lastName, clientId, clientSecret)
                .then(result => {
                    sendResponse({ success: true, data: result });
                })
                .catch(error => {
                    sendResponse({ success: false, error: error.message });
                });
        });

        // Return true for async response
        return true;
    }
});

// Find email using Hunter.io API
async function findEmailWithHunter(domain, firstName, lastName, apiKey) {
    if (!apiKey || !domain) {
        throw new Error('Missing API key or domain');
    }

    try {
        // Sanitize domain — strip any accidentally included protocol/www
        domain = domain
            .toLowerCase()
            .replace(/^https?:\/\/(www\.)?/, '')
            .replace(/\/$/, '')
            .replace(/^www\./, '');
        
        // Hunter.io Email Finder API
        const url = new URL('https://api.hunter.io/v2/email-finder');
        url.searchParams.append('domain', domain);
        
        if (firstName && firstName.trim()) {
            url.searchParams.append('first_name', firstName.trim());
        }
        
        if (lastName && lastName.trim()) {
            url.searchParams.append('last_name', lastName.trim());
        }
        
        url.searchParams.append('api_key', apiKey);

        console.log('🔍 Hunter.io Request:', {
            domain: domain,
            firstName: firstName,
            lastName: lastName
        });

        const response = await fetch(url.toString());
        
        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(
                `Hunter.io API error: ${response.status} - ${
                    errorData.errors?.[0]?.details || 'Unknown error'
                }`
            );
        }

        const data = await response.json();

        console.log('📧 Hunter.io Response:', data);

        if (data.data && data.data.email) {
            return {
                email: data.data.email,
                confidence: data.data.confidence,
                score: data.data.score,
                sources: data.data.sources
            };
        } else if (data.errors) {
            throw new Error(data.errors[0]?.details || 'Email not found');
        } else {
            return { email: null, confidence: 0 };
        }
    } catch (error) {
        console.error('❌ Hunter.io API error:', error);
        throw error;
    }
}

// Get Snov.io Token (with caching)
async function getSnovToken(clientId, clientSecret) {
    const now = Date.now();
    // Return cached token if valid (expires_in is 3600 seconds; refresh if less than 5 mins left)
    if (snovToken && snovTokenExpiry > now + 300000) {
        return snovToken;
    }

    console.log('🔑 Fetching new Snov.io access token...');

    const response = await fetch('https://api.snov.io/v1/oauth/access_token', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Snov.io authentication failed: ${response.status} - ${errText}`);
    }

    const data = await response.json();
    if (!data.access_token) {
        throw new Error('Snov.io oauth response did not contain access_token');
    }

    snovToken = data.access_token;
    const expiresInMs = (data.expires_in || 3600) * 1000;
    snovTokenExpiry = Date.now() + expiresInMs;

    console.log('🔑 Snov.io token fetched successfully. Expires in:', data.expires_in, 's');
    return snovToken;
}

// Find email using Snov.io API
async function findEmailWithSnov(domain, firstName, lastName, clientId, clientSecret) {
    if (!domain || !firstName || !lastName) {
        throw new Error('Missing domain, first name, or last name for Snov.io lookup');
    }

    try {
        const token = await getSnovToken(clientId, clientSecret);

        // Sanitize domain
        domain = domain
            .toLowerCase()
            .replace(/^https?:\/\/(www\.)?/, '')
            .replace(/\/$/, '')
            .replace(/^www\./, '');

        console.log('🔍 Snov.io Request:', { domain, firstName, lastName });

        const response = await fetch('https://api.snov.io/v1/get-emails-from-names', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                firstName: firstName,
                lastName: lastName,
                domain: domain
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Snov.io API error: ${response.status} - ${errText}`);
        }

        const data = await response.json();
        console.log('📧 Snov.io Response:', data);

        // Standard Snov.io v1 format returns { success: true, email: "...", confidence: ... }
        // or sometimes { success: true, data: { email: "...", confidence: ... } }
        if (data.success) {
            const emailObj = data.data || data;
            if (emailObj.email) {
                return {
                    email: emailObj.email,
                    confidence: (emailObj.confidence || 0) / 100 // Scale to 0-1 range to align with Hunter.io
                };
            }
        }

        // Direct fallback check
        if (data.email) {
            return {
                email: data.email,
                confidence: (data.confidence || 0) / 100
            };
        }

        return { email: null, confidence: 0 };
    } catch (error) {
        console.error('❌ Snov.io API error:', error);
        throw error;
    }
}