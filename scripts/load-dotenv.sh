# Safe loader for KEY=value files (used by scripts/dev.sh).
# Reads line by line without sourcing or eval; skips blank values and never overwrites caller vars.
load_dotenv() {
  local file="$1"
  [[ -r "$file" ]] || return 0
  local line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ "$line" =~ ^export[[:space:]]+(.*) ]]; then
      line="${BASH_REMATCH[1]}"
    fi
    [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}"
    val="${BASH_REMATCH[2]}"
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    if [[ ${#val} -ge 2 && ( "$val" == \"*\" || "$val" == \'*\' ) ]]; then
      val="${val:1:${#val}-2}"
    fi
    [[ -n "$val" ]] || continue
    [[ -v "$key" ]] && continue
    export "$key=$val"
  done <"$file"
}
