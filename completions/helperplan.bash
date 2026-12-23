# Static bash completion for helperplan. Source this file or install it in
# ~/.local/share/bash-completion/completions/helperplan.
_helperplan() {
  local cur prev
  COMPREPLY=()
  cur="${COMP_WORDS[COMP_CWORD]}"
  prev="${COMP_WORDS[COMP_CWORD-1]}"

  local entities="plan club teams members skills gamedays matches config roles locations validate assign unassign auto-assign complete-assignments remote"
  local actions="add list show edit delete duties"
  local config_types="roles locations"
  local value_flags="--file --now --season --name --league --contact-email --homepage --date --location --match-ids --opening-time --closing-time --notes --time --home-team --away-team --helper-team --role --scope --required-skill --icon --link --note --member --duty --match --gameday --team-ids --skill-ids --url --out"
  local boolean_flags="--json --yes --help --balance-duty-counts --no-balance-duty-counts --exclude-conflicts --no-exclude-conflicts"

  case "$prev" in
    --file|--now|--season|--name|--league|--contact-email|--homepage|--date|--location|--match-ids|--opening-time|--closing-time|--notes|--time|--home-team|--away-team|--helper-team|--role|--scope|--required-skill|--icon|--link|--note|--member|--duty|--match|--gameday|--team-ids|--skill-ids|--url|--out)
      return 0
      ;;
    config)
      COMPREPLY=( $(compgen -W "$config_types" -- "$cur") )
      return 0
      ;;
    remote)
      COMPREPLY=( $(compgen -W "update" -- "$cur") )
      return 0
      ;;
    plan)
      COMPREPLY=( $(compgen -W "show edit export" -- "$cur") )
      return 0
      ;;
    club|teams|members|skills|gamedays|matches|roles|locations)
      COMPREPLY=( $(compgen -W "show edit list add delete duties" -- "$cur") )
      return 0
      ;;
    assign|unassign)
      COMPREPLY=( $(compgen -W "--match --gameday --duty --member --json --now" -- "$cur") )
      return 0
      ;;
    auto-assign)
      COMPREPLY=( $(compgen -W "match" -- "$cur") )
      return 0
      ;;
  esac

  if [[ "$cur" == -* ]]; then
    COMPREPLY=( $(compgen -W "$value_flags $boolean_flags" -- "$cur") )
    return 0
  fi

  COMPREPLY=( $(compgen -W "$entities $actions" -- "$cur") )
}

complete -F _helperplan helperplan
