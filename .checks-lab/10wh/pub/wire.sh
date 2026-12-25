# A line that is slow underneath the browser: a network room of its own on this machine, with tc's delay and speed in it. Everything in the room shares one line, as on a phone.
# wire_local             a room "lab" with only its own loopback, for a site served inside it
# wire_world             a room "out" that reaches the internet through one slow line
# wire <room> <round trip ms> <down mbit> <up mbit> <packets that may wait>
netem_in() { sudo modprobe sch_netem 2>/dev/null || { sudo apt-get install -y -qq "linux-modules-extra-$(uname -r)" > /dev/null 2>&1; sudo modprobe sch_netem; }; }
wire_local() {
  netem_in; sudo ip netns add lab && sudo ip netns exec lab ip link set lo mtu 1500 && sudo ip netns exec lab ip link set lo up || return 1
  sudo ip netns exec lab ethtool -K lo tso off gso off gro off > /dev/null 2>&1; true
}
wire_world() {
  netem_in; sudo ip netns add out && sudo ip link add vout type veth peer name vin netns out || return 1
  sudo ip addr add 10.77.0.1/24 dev vout; sudo ip link set vout up
  sudo ip netns exec out ip link set lo up; sudo ip netns exec out ip addr add 10.77.0.2/24 dev vin; sudo ip netns exec out ip link set vin up; sudo ip netns exec out ip route add default via 10.77.0.1
  sudo ethtool -K vout tso off gso off gro off > /dev/null 2>&1; sudo ip netns exec out ethtool -K vin tso off gso off gro off > /dev/null 2>&1
  sudo sysctl -q -w net.ipv4.ip_forward=1
  sudo iptables -t nat -A POSTROUTING -s 10.77.0.0/24 -j MASQUERADE; sudo iptables -I FORWARD -i vout -j ACCEPT; sudo iptables -I FORWARD -o vout -j ACCEPT
  sudo mkdir -p /etc/netns/out; printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' | sudo tee /etc/netns/out/resolv.conf > /dev/null
}
wire() {
  local room=$1 rtt=$2 down=$3 up=$4 queue=$5
  case $room in
    lab) sudo ip netns exec lab tc qdisc replace dev lo root netem delay "$((rtt / 2))ms" rate "${down}mbit" limit "$queue";;
    out) sudo tc qdisc replace dev vout root netem delay "$((rtt / 2))ms" rate "${down}mbit" limit "$queue" && sudo ip netns exec out tc qdisc replace dev vin root netem delay "$((rtt / 2))ms" rate "${up}mbit" limit "$queue";;
  esac
}
# within <room> <command...>: runs it in that room as this user, with what the bench needs to know.
within() { local room=$1; shift; sudo ip netns exec "$room" sudo -u "$(id -un)" env "PATH=$PATH" "HOME=$HOME" "TENX_HOME=$TENX_HOME" "TENX_TREE=$TENX_TREE" "CI=true" "PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" "$@"; }
# line_for <device>: the brief's lines. old phone 1.6 Mbit/s, 150 ms; phone 9, 60; office 50, 20.
line_for() { case $1 in oldphone) echo "150 1.6 0.6 64";; phone) echo "60 9 3 100";; office) echo "20 50 17 250";; esac; }
began=$(date +%s); left() { [ $(( $(date +%s) - began )) -lt "$1" ]; }
# wire_home <first port> <last port>: lets the room "out" reach a site on this machine's own loopback at 10.77.0.1, over the slow line. After wire_world.
wire_home() { sudo sysctl -q -w net.ipv4.conf.vout.route_localnet=1 && sudo iptables -t nat -I PREROUTING -i vout -d 10.77.0.1 -p tcp --dport "$1:$2" -j DNAT --to-destination 127.0.0.1; }
