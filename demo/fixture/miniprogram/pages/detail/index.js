Page({
  goOrder: function () {
    wx.navigateTo({ url: '/pages/order/index?room=1' })
  },
  goPay: function () {
    wx.navigateTo({ url: '/pages/pay/index?room=1' })
  },
})
