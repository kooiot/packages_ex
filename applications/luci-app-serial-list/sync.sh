~/shells/cleanup_code.sh

scp -O -r ./root/* root@192.168.1.248:/
scp -O -r ./htdocs/* root@192.168.1.248:/www/

ssh root@192.168.1.248 '/etc/init.d/rpcd restart; /etc/init.d/serial-list restart'
