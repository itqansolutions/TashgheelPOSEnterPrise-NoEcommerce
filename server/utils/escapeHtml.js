// Escape HTML special characters in user-supplied free text before storage,
// so values are safe wherever they are injected via innerHTML across the app.
function escapeHtml(value) {
    if (typeof value !== 'string') return value;
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
module.exports = escapeHtml;
