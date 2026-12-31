//go:build integration

package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func TestCodexStdioInspection(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	write(t, filepath.Join(bin, "codex"), `#!/bin/sh
test "$1" = app-server || exit 2
while IFS= read -r request;do
case "$request" in
 *'"initialize"'*) echo '{"id":1,"result":{}}';;
 *'account/rateLimits/read'*) echo '{"method":"notice"}'; echo '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":23,"windowDurationMins":300}}}}';;
 *'model/list'*) echo '{"id":3,"result":{"data":[{"model":"new-v1","isDefault":true,"supportedReasoningEfforts":[{"reasoningEffort":"low"}]},{"model":"--bad"}]}}';;
esac
done
`)
	a, _ := testApp(t, nil)
	state, err := a.ProviderStatus("codex")
	if err != nil || len(state.Windows) != 1 || state.Windows[0].Remaining != 77 || len(state.Models) != 1 || state.Models[0].ID != "new-v1" {
		t.Fatalf("probe: %+v %v", state, err)
	}
	write(t, filepath.Join(bin, "codex"), "#!/bin/sh\nsleep 60 & wait\n")
	ctx, cancel := context.WithTimeout(t.Context(), 160*time.Millisecond)
	defer cancel()
	started := time.Now()
	result := inspectCodex(ctx, bin)
	if len(result.Windows) != 0 || result.Note == "" || time.Since(started) > 3*time.Second {
		t.Fatalf("timeout: %+v", result)
	}
}
