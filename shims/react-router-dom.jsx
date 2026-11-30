// A small hash-based router with the parts of react-router-dom that ChatTime uses.
// It is used by the esbuild build (scripts/build-esbuild.mjs). With Vite and the real
// react-router-dom installed, this file is not needed.

import {
  createContext, useCallback, useContext, useEffect, useMemo, useState, Children, isValidElement,
} from 'react';

const RouterContext = createContext(null);
const OutletContext = createContext(null);
const ParamsContext = createContext({});

let counter = 0;

function readLocation() {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  const [pathname, search = ''] = hash.split('?');
  counter += 1;
  return {
    pathname: pathname || '/', search: search ? `?${search}` : '', hash: '', state: window.history.state?.usr ?? null, key: String(counter),
  };
}

export function HashRouter({ children }) {
  const [location, setLocation] = useState(readLocation);

  useEffect(() => {
    const onChange = () => setLocation(readLocation());
    window.addEventListener('popstate', onChange);
    window.addEventListener('hashchange', onChange);
    return () => {
      window.removeEventListener('popstate', onChange);
      window.removeEventListener('hashchange', onChange);
    };
  }, []);

  const navigate = useCallback((to, options = {}) => {
    if (typeof to === 'number') { window.history.go(to); return; }
    const url = `${window.location.pathname}${window.location.search}#${to}`;
    const entry = { usr: options.state ?? null };
    if (options.replace) window.history.replaceState(entry, '', url);
    else window.history.pushState(entry, '', url);
    setLocation(readLocation());
  }, []);

  const value = useMemo(() => ({ location, navigate }), [location, navigate]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export const BrowserRouter = HashRouter;

export const useLocation = () => useContext(RouterContext).location;
export const useNavigate = () => useContext(RouterContext).navigate;
export const useParams = () => useContext(ParamsContext);

export function useSearchParams() {
  const { location, navigate } = useContext(RouterContext);
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const set = useCallback((next, options) => {
    const value = typeof next === 'function' ? next(params) : next;
    const query = new URLSearchParams(value).toString();
    navigate(`${location.pathname}${query ? `?${query}` : ''}`, options);
  }, [params, location.pathname, navigate]);
  return [params, set];
}

export function Navigate({ to, replace = false, state }) {
  const navigate = useNavigate();
  useEffect(() => { navigate(to, { replace, state }); }, [navigate, to, replace, state]);
  return null;
}

export function Outlet() {
  return useContext(OutletContext);
}

export function Link({ to, replace, state, onClick, target, children, ...rest }) {
  const navigate = useNavigate();
  const handle = (event) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || target === '_blank' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to, { replace, state });
  };
  return <a {...rest} target={target} href={`#${to}`} onClick={handle}>{children}</a>;
}

export function NavLink({ to, end = false, className, children, ...rest }) {
  const { pathname } = useLocation();
  const isActive = end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
  const computed = typeof className === 'function' ? className({ isActive }) : className;
  return (
    <Link to={to} className={computed} aria-current={isActive ? 'page' : undefined} {...rest}>
      {typeof children === 'function' ? children({ isActive }) : children}
    </Link>
  );
}

// ---- Route matching ----
export function Route() { return null; }

function toRoutes(children) {
  return Children.toArray(children).filter(isValidElement).map((child) => ({
    path: child.props.path, element: child.props.element, index: child.props.index, children: toRoutes(child.props.children),
  }));
}

function matchPath(pattern, pathname) {
  if (pattern === '*') return {};
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = pathname.split('/').filter(Boolean);
  const params = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const part = patternParts[i];
    const optional = part.endsWith('?');
    const name = part.startsWith(':') ? part.slice(1).replace('?', '') : null;
    if (pathParts[i] === undefined) {
      if (optional) continue;
      return null;
    }
    if (name) params[name] = decodeURIComponent(pathParts[i]);
    else if (part !== pathParts[i]) return null;
  }
  return pathParts.length > patternParts.length ? null : params;
}

function matchRoutes(routes, pathname) {
  for (const route of routes) {
    if (route.children.length && route.path === undefined) {
      const inner = matchRoutes(route.children, pathname);
      if (inner) return [{ route, params: {} }, ...inner];
    } else if (route.path !== undefined) {
      const params = matchPath(route.path, pathname);
      if (params) return [{ route, params }];
    }
  }
  return null;
}

export function Routes({ children }) {
  const { pathname } = useLocation();
  const routes = useMemo(() => toRoutes(children), [children]);
  const chain = matchRoutes(routes, pathname);
  if (!chain) return null;
  const params = Object.assign({}, ...chain.map((item) => item.params));
  let rendered = null;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    rendered = <OutletContext.Provider value={rendered}>{chain[i].route.element}</OutletContext.Provider>;
  }
  return <ParamsContext.Provider value={params}>{rendered}</ParamsContext.Provider>;
}
