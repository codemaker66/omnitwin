# What both jobs of this part share. Text is sorted and compared as the live provider does by default (C.UTF-8), so accents behave as they would there.
eval "$(declare -f db_up | sed 's/--locale=C /--locale=C.UTF-8 /')"
sq() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }
# variants <db>: copies of one venue: <db> as today, <db>_one with four plain indexes, <db>_ix with the trigram indexes as well, <db>_set the same with random_page_cost 1.1 (the planner told that a page found by index is not four times dearer). Says how long each index takes and how big it is.
variants() {
  local db=$1
  createdb -T "$db" "${db}_one" && indexes "${db}_one" indexes.sql && createdb -T "${db}_one" "${db}_ix" && indexes "${db}_ix" trigrams.sql \
    && createdb -T "${db}_ix" "${db}_set" && sq -d "${db}_set" -c "ALTER DATABASE ${db}_set SET random_page_cost = 1.1"
}
indexes() {
  local db=$1 file=$2 line name b
  sq -d "$db" -c "CREATE EXTENSION IF NOT EXISTS pg_trgm" 2> /dev/null
  while read -r line; do
    [[ "$line" == CREATE\ INDEX* ]] || continue
    name=$(awk '{print $3}' <<< "$line"); b=$(date +%s%N); sq -d "$db" -c "$line" || return 1
    echo "INDEX $db $name built in $(( ($(date +%s%N) - b) / 1000000 )) ms, $(sq -d "$db" -c "select pg_size_pretty(pg_relation_size('$name'))")"
  done < <(grep -v '^--' "$LAB/$file" | tr '\n' ' ' | sed 's/;/;\n/g' | sed 's/^ *//')
  sq -d "$db" -c "VACUUM ANALYZE"
}
