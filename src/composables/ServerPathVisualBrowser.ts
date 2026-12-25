import { useDebounceFn } from '@vueuse/core'
import { ref, watch } from 'vue'
import { ServerDirectoryFetcher } from './ServerDirectoryFetcher'
import { useServerPathConfig } from './ServerPathConfig'
import { PathNavigationDirection, PathSelectionMode } from '@/constants/vuetorrent'
import { basename, driveRoot, nearestDirectory, stripTrailingSeparator, withTrailingSeparator } from '@/helpers'

export function useServerPathVisualBrowserNavigation(
  initialPath: string | undefined,
  defaultRoot: string = '/',
  separator: '/' | '\\' = '/',
  initialPathIsDirectory: boolean = false
) {
  // A directory chosen in a path field loses its trailing separator (qBittorrent strips it), so without this the explorer would open its
  // parent and merely select it. A relative name has no directory to open, so it still falls back to the root.
  const initialDirectory =
    initialPathIsDirectory && initialPath && /[/\\]/.test(initialPath) ? withTrailingSeparator(initialPath, separator) : nearestDirectory(initialPath) || defaultRoot
  const currentPath = ref(initialDirectory)
  const historyStack = ref<string[]>([])
  const forwardStack = ref<string[]>([])

  function rootOf(path: string): string {
    return driveRoot(path, separator) ?? defaultRoot
  }

  function navigateTo(path: string): boolean {
    if (!path) return false
    const normalized = withTrailingSeparator(path, separator)
    if (normalized === currentPath.value) return false
    historyStack.value.push(currentPath.value)
    forwardStack.value = []
    currentPath.value = normalized
    return true
  }

  function navigate(direction: PathNavigationDirection): boolean {
    switch (direction) {
      case PathNavigationDirection.UP: {
        const parent = nearestDirectory(stripTrailingSeparator(currentPath.value))
        return parent ? navigateTo(parent) : false
      }
      case PathNavigationDirection.ROOT:
        return navigateTo(rootOf(currentPath.value))
      case PathNavigationDirection.BACK: {
        const previousPath = historyStack.value.pop()
        if (previousPath === undefined) return false
        forwardStack.value.push(currentPath.value)
        currentPath.value = previousPath
        return true
      }
      case PathNavigationDirection.FORWARD: {
        const nextPath = forwardStack.value.pop()
        if (nextPath === undefined) return false
        historyStack.value.push(currentPath.value)
        currentPath.value = nextPath
        return true
      }
    }
  }

  function canNavigate(direction: PathNavigationDirection): boolean {
    switch (direction) {
      case PathNavigationDirection.UP: {
        const parent = nearestDirectory(stripTrailingSeparator(currentPath.value))
        return !!parent && parent !== currentPath.value
      }
      case PathNavigationDirection.ROOT:
        // toLowerCase for Windows (e.g. `C:\` vs `c:\`)
        return currentPath.value.toLowerCase() !== rootOf(currentPath.value).toLowerCase()
      case PathNavigationDirection.BACK:
        return historyStack.value.length > 0
      case PathNavigationDirection.FORWARD:
        return forwardStack.value.length > 0
    }
  }

  return { currentPath, canNavigate, navigateTo, navigate }
}

export function useServerPathVisualBrowser(initialPath: string | undefined, fetcher: ServerDirectoryFetcher) {
  const { separator, defaultRoot } = useServerPathConfig()
  const { entries, isLoading, error, load, loadDirectoryOrParent } = fetcher
  const {
    currentPath,
    canNavigate,
    navigateTo: navigateToStack,
    navigate: navigateStack,
  } = useServerPathVisualBrowserNavigation(initialPath, defaultRoot.value, separator.value, fetcher.selectionMode === PathSelectionMode.DIRECTORY)

  // Navigate when user types a new path (a new directory).
  const debouncedNavigateToAndLoad = useDebounceFn(navigateToAndLoad, 500)

  /** Whether it is still unknown which directory to start in. */
  const isResolving = ref(false)

  // Navigating overrides a pending resolution of the initial directory.
  function loadCurrentPath() {
    isResolving.value = false
    void load(currentPath.value)
  }

  function navigateToAndLoad(path: string) {
    if (navigateToStack(path)) loadCurrentPath()
  }

  function navigateAndLoad(direction: PathNavigationDirection) {
    if (navigateStack(direction)) loadCurrentPath()
  }

  /** The path in the top navigation bar. */
  const typedPath = ref(currentPath.value)
  function syncTypedPath() {
    typedPath.value = currentPath.value
  }

  function navigateTo(path: string) {
    debouncedNavigateToAndLoad.cancel()
    navigateToAndLoad(path)
    syncTypedPath()
  }

  function navigate(direction: PathNavigationDirection) {
    debouncedNavigateToAndLoad.cancel()
    navigateAndLoad(direction)
    syncTypedPath()
  }

  function submitTypedPath() {
    navigateTo(nearestDirectory(typedPath.value.trim()))
  }

  watch(typedPath, path => {
    const parent = nearestDirectory(path)
    if (parent && parent !== currentPath.value) void debouncedNavigateToAndLoad(parent)
    else debouncedNavigateToAndLoad.cancel()
  })

  // An initial path like `/home/user` may be a directory to open, rather than an entry to select in `/home/`.
  async function loadInitialDirectory() {
    const name = basename(initialPath)
    const isProbeable = !!initialPath && /[/\\]/.test(initialPath) && !!name && name !== '.' && name !== '..'
    if (fetcher.selectionMode === PathSelectionMode.FILE || !isProbeable) return load(currentPath.value)

    isResolving.value = true
    const loadedPath = await loadDirectoryOrParent(withTrailingSeparator(initialPath, separator.value))
    if (loadedPath) {
      currentPath.value = loadedPath
      syncTypedPath()
    }
    isResolving.value = false
  }

  void loadInitialDirectory()

  return {
    isResolving,
    currentPath,
    entries,
    isLoading,
    error,
    canNavigate,
    navigateTo,
    navigate,
    typedPath,
    submitTypedPath,
    separator,
  }
}
