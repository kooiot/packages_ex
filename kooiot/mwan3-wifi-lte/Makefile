#
# Copyright (C) 2026 KooIoT.com
# 

include $(TOPDIR)/rules.mk

PKG_NAME:=mwan3-wifi-lte
PKG_VERSION:=2026.11.25
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk

define Package/mwan3-wifi-lte
  SECTION:=kooiot
  CATEGORY:=KooIoT
  TITLE:=Multi-WAN switch between WIFI and LTE
  URL:=http://kooiot.com
  PKGARCH:=all
  DEPENDS:=+luci-app-mwan3
endef

define Build/Compile
endef

define Package/mwan3-wifi-lte/install
	$(CP) ./files/* $(1)
endef

$(eval $(call BuildPackage,mwan3-wifi-lte))
