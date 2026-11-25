#
# Copyright (C) 2018-2021 KooIoT.com
#
# This is free software, licensed under MIT
# See /LICENSE for more information.
# 

include $(TOPDIR)/rules.mk

PKG_NAME:=yolink
PKG_VERSION:=20261125
PKG_RELEASE:=1

PKG_ARCH=$(ARCH_PACKAGES)
PKG_MAINTAINER:=Dirk Chang <dirk@kooiot.com>

include $(INCLUDE_DIR)/package.mk

PKG_SOURCE:=$(PKG_NAME)-$(PKG_ARCH)-$(PKG_VERSION).zip
VERSION_NUMBER:=19.07
PRODUCT_FILE:=xsproduct_h30.xml

ifeq ($(PKG_ARCH),arm_cortex-a9_neon)
SYMLINK_MD5SUM:=
VERSION_NUMBER=17.01
endif
ifeq ($(PKG_ARCH),arm_cortex-a7_neon-vfpv4)
SYMLINK_MD5SUM=f5e624284c774309e209736d096d6d1c
VERSION_NUMBER=19.07
endif
ifeq ($(PKG_ARCH),aarch64_generic)
SYMLINK_MD5SUM=e0d0c54b032c71a0808fe8c0558f12bf
VERSION_NUMBER=22.03
PRODUCT_FILE:=xsproduct_rk3.xml
endif

RSTRIP:=:
STRIP:=:

SYMLINK_URL:=http://openwrt.kooiot.com/download/bin/openwrt/$(VERSION_NUMBER)

define Download/yolink
	FILE:=$(PKG_SOURCE)
	URL:=$(SYMLINK_URL)/$(PKG_ARCH)/yolink/
	URL_FILE:=$(PKG_VERSION).zip
	HASH:=$(SYMLINK_MD5SUM)
endef
$(eval $(call Download,yolink))

define Package/yolink
  SECTION:=kooiot
  CATEGORY:=KooIoT
  TITLE:=SymLink
  URL:=http://www.symid.com
  PROVIDES:=symlink-app
  CONFLICTS:=symlink
  DEPENDS:=+libstdcpp +luci \
		+libcurl +zip +unzip +zlib +symlink-psn \
		+tlink-utility \
		+(LINUX_5_4||LINUX_5_15||LINUX_6_1):libopenssl \
		+@(LINUX_5_4||LINUX_5_15||LINUX_6_1):OPENSSL_WITH_NPN \
		+@(LINUX_5_4||LINUX_5_15||LINUX_6_1):OPENSSL_WITH_SM234 \
		+@(LINUX_5_4||LINUX_5_15||LINUX_6_1):OPENSSL_ENGINE_BUILTIN \
		+!(LINUX_5_4||LINUX_5_15||LINUX_6_1):libopenssl-v1
endef

define Package/yolink/description
	SymLink application is an IOT gateway solution
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)/src
	unzip -d $(PKG_BUILD_DIR)/src $(DL_DIR)/$(PKG_SOURCE)
endef

define Build/Configure
endef

define Build/Compile
endef

define Package/yolink/install
	$(INSTALL_DIR) $(1)/mnt/yolink_pkg
	$(CP) ./files/$(PRODUCT_FILE) $(1)/mnt/yolink_pkg/xsproduct.xml
	$(CP) -rf $(PKG_BUILD_DIR)/src/sympad/* $(1)/mnt/yolink_pkg
	chmod a+x $(1)/mnt/yolink_pkg/yodog.ex
	chmod a+x $(1)/mnt/yolink_pkg/yodaemon.exa
	chmod a+x $(1)/mnt/yolink_pkg/yokernal.exa

	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files/symlink.init $(1)/etc/init.d/symlink
endef

define Package/yolink/postinst
	#!/bin/sh
	[ -n "$${IPKG_INSTROOT}" ] && exit 0	# if run within buildroot exit

	# Start service
	/etc/init.d/symlink enable && /etc/init.d/symlink start >/dev/null 2>&1

	exit 0
endef

define Package/yolink/prerm
	#!/bin/sh
	[ -n "$${IPKG_INSTROOT}" ] && exit 0	# if run within buildroot exit

	/etc/init.d/symlink stop
	/etc/init.d/symlink disable

	exit 0
endef

$(eval $(call BuildPackage,yolink))
