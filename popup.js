// Popup.js - Handle API key management and Hunter.io integration

// Load saved settings when popup opens

document.addEventListener('DOMContentLoaded', () => {
    loadSettings();

    document.getElementById('saveBtn')
        ?.addEventListener('click', saveApiKey);

    document.getElementById('testBtn')
        ?.addEventListener('click', testApiKey);

    document.getElementById('deleteBtn')
        ?.addEventListener('click', deleteApiKey);

    document.getElementById('togglePasswordBtn')
        ?.addEventListener('click', togglePassword);

    document.getElementById('settingsTab')
        ?.addEventListener('click', (e) => switchTab('settings', e.currentTarget));

    document.getElementById('featuresTab')
        ?.addEventListener('click', (e) => switchTab('features', e.currentTarget));

    document.getElementById('helpTab')
        ?.addEventListener('click', (e) => switchTab('help', e.currentTarget));

    // Snov.io Listeners
    document.getElementById('saveSnovBtn')
        ?.addEventListener('click', saveSnovCredentials);

    document.getElementById('testSnovBtn')
        ?.addEventListener('click', testSnovCredentials);

    document.getElementById('deleteSnovBtn')
        ?.addEventListener('click', deleteSnovCredentials);

    document.getElementById('toggleSnovSecretBtn')
        ?.addEventListener('click', toggleSnovSecret);

    document.getElementById('extractEmails')
        ?.addEventListener('change', e =>
            saveSetting('extractEmails', e.target.checked));

    document.getElementById('extractCompany')
        ?.addEventListener('change', e =>
            saveSetting('extractCompany', e.target.checked));

    document.getElementById('autoNotify')
        ?.addEventListener('change', e =>
            saveSetting('autoNotify', e.target.checked));
});

// Switch between tabs
function switchTab(tabName, clickedButton) {
    // Hide all tabs
    document.querySelectorAll('.tab-content').forEach(tab => {
        tab.classList.remove('active');
    });
    
    // Remove active class from all buttons
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    
    // Show selected tab
    document.getElementById(tabName).classList.add('active');
    
    // Mark button as active
    if (clickedButton) {
        clickedButton.classList.add('active');
    }
}

// Load saved settings
function loadSettings() {
    chrome.storage.sync.get([
        'hunterApiKey',
        'snovClientId',
        'snovClientSecret',
        'extractEmails',
        'extractCompany',
        'autoNotify'
    ], (result) => {
        if (result.hunterApiKey) {
            document.getElementById('apiKey').value = result.hunterApiKey;
        }
        if (result.snovClientId) {
            document.getElementById('snovClientId').value = result.snovClientId;
        }
        if (result.snovClientSecret) {
            document.getElementById('snovClientSecret').value = result.snovClientSecret;
        }
        
        updateStatusIndicator();
        
        document.getElementById('extractEmails').checked = result.extractEmails !== false;
        document.getElementById('extractCompany').checked = result.extractCompany !== false;
        document.getElementById('autoNotify').checked = result.autoNotify !== false;
    });
}

// Save API Key
function saveApiKey() {
    const apiKey = document.getElementById('apiKey').value.trim();
    
    if (!apiKey) {
        showStatus('Please enter an API key', 'error');
        return;
    }
    
    // Validate format (Hunter.io keys are usually hex strings)
    if (apiKey.length < 10) {
        showStatus('API key seems too short. Check if you copied it correctly.', 'warning');
        return;
    }
    
    chrome.storage.sync.set({ hunterApiKey: apiKey }, () => {
        showStatus('✓ API key saved successfully!', 'success');
        updateStatusIndicator();
        
        // Notify content scripts
        chrome.tabs.query({url: '*://www.linkedin.com/*'}, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, {
                    type: 'API_KEY_UPDATED',
                    apiKey: apiKey
                }).catch(() => {
                    // Tab might not have content script loaded
                });
            });
        });
    });
}

// Test API Key
function testApiKey() {
    const apiKey = document.getElementById('apiKey').value.trim();
    
    if (!apiKey) {
        showStatus('Please enter an API key first', 'error');
        return;
    }
    
    showLoading(true);
    showStatus('', 'info');
    
    // Test the API key with a simple call
    testHunterAPI(apiKey).then(result => {
        showLoading(false);
        if (result.success) {
            showStatus(`✓ API key is valid! Quota: ${result.quota}`, 'success');
            updateStatusIndicator();
        } else {
            showStatus(`✗ API Error: ${result.error}`, 'error');
        }
    }).catch(error => {
        showLoading(false);
        showStatus(`✗ Test failed: ${error.message}`, 'error');
    });
}

// Test Hunter API Key
function testHunterAPI(apiKey) {
    return new Promise((resolve, reject) => {
        // Use a CORS proxy to avoid browser restrictions
        const url = `https://api.hunter.io/v2/account?api_key=${apiKey}`;
        
        fetch(url)
            .then(response => response.json())
            .then(data => {
                if (data.data) {
                    resolve({
                        success: true,
                        quota: `${data.data.calls.remaining}/${data.data.calls.limit}`
                    });
                } else if (data.errors) {
                    resolve({
                        success: false,
                        error: data.errors[0]?.details || 'Invalid API key'
                    });
                } else {
                    resolve({
                        success: false,
                        error: 'Unknown error'
                    });
                }
            })
            .catch(error => {
                reject(new Error(`Network error: ${error.message}`));
            });
    });
}

// Delete API Key
function deleteApiKey() {
    if (confirm('Are you sure? This will disable email finding.')) {
        chrome.storage.sync.remove(['hunterApiKey'], () => {
            document.getElementById('apiKey').value = '';
            showStatus('✓ API key removed', 'info');
            updateStatusIndicator();
            
            // Notify content scripts
            chrome.tabs.query({url: '*://www.linkedin.com/*'}, (tabs) => {
                tabs.forEach(tab => {
                    chrome.tabs.sendMessage(tab.id, {
                        type: 'API_KEY_REMOVED'
                    }).catch(() => {});
                });
            });
        });
    }
}

// Toggle password visibility
function togglePassword() {
    const input = document.getElementById('apiKey');
    const toggle = document.getElementById('togglePasswordBtn');
    
    if (input.type === 'password') {
        input.type = 'text';
        toggle.textContent = '🙈';
    } else {
        input.type = 'password';
        toggle.textContent = '👁️';
    }
}

// Update status indicator
function updateStatusIndicator() {
    chrome.storage.sync.get(['hunterApiKey', 'snovClientId', 'snovClientSecret'], (result) => {
        const hasHunter = !!result.hunterApiKey;
        const hasSnov = !!(result.snovClientId && result.snovClientSecret);
        
        const indicator = document.getElementById('statusIndicator');
        const modeIndicator = document.getElementById('modeIndicator');
        const statusText = document.getElementById('apiStatusText');
        
        if (hasHunter || hasSnov) {
            indicator.textContent = '✅';
            indicator.style.color = '#4caf50';
            modeIndicator.textContent = '🔍';
            
            let activeServices = [];
            if (hasHunter) activeServices.push('Hunter.io');
            if (hasSnov) activeServices.push('Snov.io');
            
            statusText.innerHTML = `Email finding is enabled using <strong>${activeServices.join(' & ')}</strong>.`;
        } else {
            indicator.textContent = '⚠️';
            indicator.style.color = '#ff9800';
            modeIndicator.textContent = '📋';
            statusText.textContent = 'API keys not configured. Running in basic mode.';
        }
    });
}

// Snov.io credentials management functions
function toggleSnovSecret() {
    const input = document.getElementById('snovClientSecret');
    const toggle = document.getElementById('toggleSnovSecretBtn');
    
    if (input.type === 'password') {
        input.type = 'text';
        toggle.textContent = '🙈';
    } else {
        input.type = 'password';
        toggle.textContent = '👁️';
    }
}

function saveSnovCredentials() {
    const clientId = document.getElementById('snovClientId').value.trim();
    const clientSecret = document.getElementById('snovClientSecret').value.trim();
    
    if (!clientId || !clientSecret) {
        showSnovStatus('Please enter both Client ID and Client Secret', 'error');
        return;
    }
    
    chrome.storage.sync.set({ 
        snovClientId: clientId,
        snovClientSecret: clientSecret
    }, () => {
        showSnovStatus('✓ Snov.io credentials saved successfully!', 'success');
        updateStatusIndicator();
        
        chrome.tabs.query({url: '*://www.linkedin.com/*'}, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, {
                    type: 'SNAV_KEYS_UPDATED', // matches both spellings just in case
                    clientId: clientId,
                    clientSecret: clientSecret
                }).catch(() => {});
            });
        });
    });
}

async function testSnovAPI(clientId, clientSecret) {
    try {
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
        
        const data = await response.json();
        if (response.ok && data.access_token) {
            return { success: true };
        } else {
            return { success: false, error: data.error_description || data.message || 'Invalid credentials' };
        }
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function testSnovCredentials() {
    const clientId = document.getElementById('snovClientId').value.trim();
    const clientSecret = document.getElementById('snovClientSecret').value.trim();
    
    if (!clientId || !clientSecret) {
        showSnovStatus('Please enter both Client ID and Client Secret', 'error');
        return;
    }
    
    showSnovLoading(true);
    showSnovStatus('', 'info');
    
    testSnovAPI(clientId, clientSecret).then(result => {
        showSnovLoading(false);
        if (result.success) {
            showSnovStatus('✓ Snov.io credentials are valid!', 'success');
            updateStatusIndicator();
        } else {
            showSnovStatus(`✗ Snov.io Error: ${result.error}`, 'error');
        }
    }).catch(error => {
        showSnovLoading(false);
        showSnovStatus(`✗ Test failed: ${error.message}`, 'error');
    });
}

function deleteSnovCredentials() {
    if (confirm('Are you sure? This will remove Snov.io credentials.')) {
        chrome.storage.sync.remove(['snovClientId', 'snovClientSecret'], () => {
            document.getElementById('snovClientId').value = '';
            document.getElementById('snovClientSecret').value = '';
            showSnovStatus('✓ Snov.io credentials removed', 'info');
            updateStatusIndicator();
            
            chrome.tabs.query({url: '*://www.linkedin.com/*'}, (tabs) => {
                tabs.forEach(tab => {
                    chrome.tabs.sendMessage(tab.id, {
                        type: 'SNOV_KEYS_REMOVED'
                    }).catch(() => {});
                });
            });
        });
    }
}

function showSnovStatus(message, type) {
    const statusEl = document.getElementById('snovStatus');
    statusEl.textContent = message;
    statusEl.className = `status ${type}`;
    
    if (type === 'success' || type === 'info') {
        setTimeout(() => {
            statusEl.className = 'status';
        }, 4000);
    }
}

function showSnovLoading(show) {
    document.getElementById('snovLoading').style.display = show ? 'block' : 'none';
}

// Save extension settings
function saveSetting(key, value) {
    chrome.storage.sync.set({ [key]: value }, () => {
        // Notify content scripts of setting change
        chrome.tabs.query({url: '*://www.linkedin.com/*'}, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, {
                    type: 'SETTING_UPDATED',
                    key: key,
                    value: value
                }).catch(() => {});
            });
        });
    });
}

// Allow Enter key to save API key
document.addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && document.getElementById('apiKey') === document.activeElement) {
        saveApiKey();
    }
});