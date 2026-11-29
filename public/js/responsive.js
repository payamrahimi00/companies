function toggleMobileSidebar(forceOpen) {
    const sidebar = document.getElementById('sidebarPanel');
    const backdrop = document.getElementById('sidebarBackdrop');
    const toggle = document.getElementById('mobileMenuToggle');
    if (window.innerWidth > 900 || sidebar.hidden) return;

    const open = typeof forceOpen === 'boolean'
        ? forceOpen
        : !sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', open);
    backdrop.classList.toggle('visible', open);
    document.body.classList.toggle('sidebar-open', open);
    toggle.setAttribute('aria-expanded', String(open));
}

function mobileNavigate(targetId, openSidebar) {
    if (openSidebar) {
        toggleMobileSidebar(true);
        return;
    }

    toggleMobileSidebar(false);
    const target = document.getElementById(targetId);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

window.addEventListener('resize', () => {
    if (window.innerWidth > 900) {
        const sidebar = document.getElementById('sidebarPanel');
        const backdrop = document.getElementById('sidebarBackdrop');
        const toggle = document.getElementById('mobileMenuToggle');
        if (sidebar) sidebar.classList.remove('mobile-open');
        if (backdrop) backdrop.classList.remove('visible');
        document.body.classList.remove('sidebar-open');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
    }
});

document.addEventListener('keydown', event => {
    if (event.key === 'Escape') toggleMobileSidebar(false);
});
