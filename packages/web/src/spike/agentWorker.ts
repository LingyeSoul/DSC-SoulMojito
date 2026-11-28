// Side-effect registration only: the runtime installs its `message` handler on the worker
// global scope as soon as this module is evaluated. The page never imports it directly.
import '@dsc/browser-runtime/worker'
