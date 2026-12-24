import { splitAndChain } from '../../../src/core/execApproval/splitAndChain';

describe('splitAndChain', () => {
  it('splits a top-level && chain into separate steps', () => {
    expect(
      splitAndChain(
        'mcp-client call-tool linear SearchEntities \'{"queries":["AGE-2987"]}\' > /tmp/search_out.json && head -c 200 /tmp/search_out.json && echo "==" && genson /tmp/search_out.json',
      ),
    ).toEqual([
      'mcp-client call-tool linear SearchEntities \'{"queries":["AGE-2987"]}\' > /tmp/search_out.json',
      'head -c 200 /tmp/search_out.json',
      'echo "=="',
      'genson /tmp/search_out.json',
    ]);
  });

  it('does not split && inside quotes, substitutions, or heredoc bodies', () => {
    expect(splitAndChain('echo "a && b" && pwd')).toEqual(['echo "a && b"', 'pwd']);
    expect(splitAndChain('echo $(printf "a && b") && pwd')).toEqual(['echo $(printf "a && b")', 'pwd']);
    expect(splitAndChain("cat << 'EOF'\nfoo && bar\nEOF\npython3 /tmp/x.py")).toEqual([
      "cat << 'EOF'\nfoo && bar\nEOF\npython3 /tmp/x.py",
    ]);
  });

  it('returns undefined for an unreadable chain', () => {
    expect(splitAndChain('ls &&')).toBeUndefined();
    expect(splitAndChain('echo "unterminated')).toBeUndefined();
  });
});
