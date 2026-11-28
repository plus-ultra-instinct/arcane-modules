# Syntax-check every tracked script and refuse whitespace errors.
lint:
    git ls-files '*.js' | xargs -n1 node --check
    git diff --check $(git rev-list --max-parents=0 HEAD)
    git diff --check --cached

# The SDK check and the bundle checks; test files live outside the modules.
test:
    node --test sdk/*.test.js test/*.test.js
